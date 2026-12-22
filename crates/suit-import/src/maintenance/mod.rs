//! Startup only. Keep the lock for the life of the host. A prepared operation
//! is private, expires, and is consumed by one native confirmation.
mod candidate;
mod files;
#[cfg(test)]
mod tests;

use crate::{
    Blocker, Report, Result, inspect_v1,
    snapshot::{present, validate},
};
use files::Hash;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use suit_core::DataEnvironment::{self, Demo, Production};
use tempfile::{NamedTempFile, TempDir};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Selection {
    current: DataEnvironment,
    demo: Option<String>,
    production: Option<String>,
}

impl Selection {
    fn generation(&self, env: DataEnvironment) -> Option<&str> {
        match env {
            Demo => self.demo.as_deref(),
            Production => self.production.as_deref(),
        }
    }

    fn install(&mut self, env: DataEnvironment, id: String) {
        self.current = env;
        match env {
            Demo => self.demo = Some(id),
            Production => self.production = Some(id),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Intent {
    id: String,
    env: DataEnvironment,
    old: Option<Hash>,
    new: Hash,
    wallet_backup: Option<Hash>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct State {
    selected: Selection,
    pending: Option<Intent>,
    unresolved_v1: bool,
}

fn valid_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id)
}

fn database(root: &Path, env: DataEnvironment) -> PathBuf {
    root.join(match env {
        Demo => "suit.demo.sqlite",
        Production => "suit.sqlite",
    })
}

pub struct Maintenance {
    root: PathBuf,
    _lock: File,
    state: State,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Import,
    Replace,
    StartEmpty,
}

pub struct Review {
    pub id: String,
    pub action: Action,
    pub candidate: Report,
    pub destination: Option<Report>,
    pub recovery_sha256: Option<String>,
    pub source_sha256: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Recovery {
    Finish,
    Revert,
    Stop,
}

struct Plan {
    review: Review,
    dir: TempDir,
    source: Option<(PathBuf, Hash)>,
    old: Option<Hash>,
    candidate: Hash,
    wallet_backup: Option<Hash>,
    prepared: Instant,
}

fn ready(report: &Report) -> Result<()> {
    match report.blockers.first() {
        Some(e) => Err(*e),
        None => Ok(()),
    }
}

/// Bind the selected generation, delay boundary and audit record together.
/// Existing SUIT installations have neither a generation nor an install event.
pub async fn check_binding(
    conn: &mut sqlx::SqliteConnection,
    generation: Option<&str>,
) -> Result<()> {
    let setting: Option<(String, i64)> = sqlx::query_as(
        "SELECT value_json,updated_at FROM application_settings WHERE key='suit_profile_installed'",
    )
    .fetch_optional(&mut *conn)
    .await?;
    let records: Vec<(Option<String>, i64)> = sqlx::query_as(
        "SELECT target_id,created_at FROM audit_logs WHERE action='suit.profile.installed' LIMIT 2",
    )
    .fetch_all(&mut *conn)
    .await?;
    match (generation, setting, records.as_slice()) {
        (None, None, []) => Ok(()),
        (Some(id), Some((value, at)), [(Some(event), time)])
            if id == event
                && at == *time
                && serde_json::from_str::<String>(&value).is_ok_and(|stored| stored == id) =>
        {
            Ok(())
        }
        _ => Err(Blocker::RecoveryRequired),
    }
}

impl Maintenance {
    pub fn start(root: &Path) -> Result<Self> {
        fs::create_dir_all(root)?;
        files::directory(root)?;
        let lock = root.join("profile.lock");
        if present(&lock)? {
            validate(&lock, &[])?;
        }
        let file = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(lock)?;
        fs2::FileExt::try_lock_exclusive(&file).map_err(|_| Blocker::Busy)?;
        let state = Self::read(root)?;
        Ok(Self {
            root: root.to_owned(),
            _lock: file,
            state,
        })
    }

    fn read(root: &Path) -> Result<State> {
        let path = root.join("profile.json");
        if !present(&path)? {
            return Ok(State {
                selected: Selection {
                    current: Demo,
                    demo: None,
                    production: None,
                },
                pending: None,
                unresolved_v1: false,
            });
        }
        validate(&path, &[])?;
        if path.metadata()?.len() > 8192 {
            return Err(Blocker::RecoveryRequired);
        }
        let state: State =
            serde_json::from_slice(&fs::read(path)?).map_err(|_| Blocker::RecoveryRequired)?;
        if [
            state.selected.demo.as_deref(),
            state.selected.production.as_deref(),
            state.pending.as_ref().map(|p| p.id.as_str()),
        ]
        .into_iter()
        .flatten()
        .any(|id| !valid_id(id))
        {
            return Err(Blocker::RecoveryRequired);
        }
        Ok(state)
    }

    fn save(&mut self, next: State) -> Result<()> {
        if Self::read(&self.root)? != self.state {
            return Err(Blocker::SourceChanged);
        }
        let mut file = NamedTempFile::new_in(&self.root)?;
        file.write_all(&serde_json::to_vec(&next).map_err(|_| Blocker::InvalidData)?)?;
        file.as_file().sync_all()?;
        file.persist(self.root.join("profile.json"))
            .map_err(|_| Blocker::RecoveryRequired)?;
        self.state = next;
        files::sync_dir(&self.root)
    }

    pub fn selected(&self) -> Result<DataEnvironment> {
        if self.state.pending.is_some() {
            return Err(Blocker::RecoveryRequired);
        }
        let env = self.state.selected.current;
        let path = database(&self.root, env);
        if present(&path)? {
            validate(&path, &[])?;
            if path.metadata()?.len() < 100 {
                return Err(Blocker::InvalidData);
            }
        } else if env == Production || self.root.join("profile.json").try_exists()? {
            return Err(Blocker::MissingTarget);
        }
        Ok(env)
    }

    /// Keep newly installed profiles separate from all earlier OBS keys and Twitch links.
    pub fn generation(&self) -> Result<Option<&str>> {
        Ok(self.state.selected.generation(self.selected()?))
    }

    pub fn exists(&self, env: DataEnvironment) -> Result<bool> {
        let exists = present(&database(&self.root, env))?;
        if !exists && self.state.selected.generation(env).is_some() {
            return Err(Blocker::MissingTarget);
        }
        Ok(exists)
    }

    pub fn pending(&self) -> Option<(&str, DataEnvironment, bool)> {
        self.state
            .pending
            .as_ref()
            .map(|p| (p.id.as_str(), p.env, p.old.is_some()))
    }

    /// A diagnosis is never consent. Remember unresolved production obligations
    /// across restarts so an empty profile cannot bypass them.
    pub async fn diagnose(&mut self, path: &Path, env: DataEnvironment) -> Result<Report> {
        self.selected()?;
        let report = inspect_v1(path, env, std::slice::from_ref(&self.root)).await?;
        if env == Production {
            let unresolved = report.blockers.iter().any(|b| *b != Blocker::LegacyWallet);
            if unresolved != self.state.unresolved_v1 {
                self.save(State {
                    unresolved_v1: unresolved,
                    ..self.state.clone()
                })?;
            }
        }
        Ok(report)
    }

    /// A switch reuses the existing file. It never creates or migrates one.
    pub async fn switch(
        &mut self,
        env: DataEnvironment,
        confirm: impl FnOnce(&Report) -> bool,
    ) -> Result<bool> {
        self.selected()?;
        if !self.exists(env)? {
            return Err(Blocker::MissingTarget);
        }
        let path = database(&self.root, env);
        let hash = files::hash(&path)?;
        let report = candidate::inspect(&path, env, self.state.selected.generation(env)).await?;
        if report.blockers.contains(&Blocker::LegacyWallet) {
            return Err(Blocker::LegacyWallet);
        }
        let start = Instant::now();
        if !confirm(&report) {
            return Ok(false);
        }
        if start.elapsed() > Duration::from_secs(300) {
            return Err(Blocker::Expired);
        }
        let _guard = files::guard(&path, hash, false)?;
        let mut next = self.state.clone();
        next.selected.current = env;
        self.save(next)?;
        Ok(true)
    }

    pub async fn import(
        &mut self,
        path: &Path,
        env: DataEnvironment,
        confirm: impl FnOnce(&Review) -> bool,
    ) -> Result<bool> {
        let plan = self.prepare(Some(path), env).await?;
        self.commit(plan, confirm).await
    }

    pub async fn start_empty(&mut self, confirm: impl FnOnce(&Review) -> bool) -> Result<bool> {
        let plan = self.prepare(None, Production).await?;
        self.commit(plan, confirm).await
    }

    async fn prepare(&mut self, path: Option<&Path>, env: DataEnvironment) -> Result<Plan> {
        self.selected()?;
        let exists = self.exists(env)?;
        if path.is_none() {
            if exists {
                return Err(Blocker::ExistingTarget);
            }
            if self.state.unresolved_v1 {
                return Err(Blocker::InconsistentState);
            }
        }
        let id = Uuid::new_v4().to_string();
        let base = self.root.join("profile-recovery");
        fs::create_dir_all(&base)?;
        files::directory(&base)?;
        let mut builder = tempfile::Builder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            builder.permissions(fs::Permissions::from_mode(0o700));
        }
        let dir = builder.prefix(&id).rand_bytes(0).tempdir_in(&base)?;
        let work = dir.path();
        let mut source = None;
        let mut original = None;
        if let Some(path) = path {
            validate(path, std::slice::from_ref(&self.root))?;
            let initial = files::hash(path)?;
            let report = self.diagnose(path, env).await?;
            ready(&report)?;
            let staged = work.join("source.sqlite");
            let hash = files::copy(path, &staged, std::slice::from_ref(&self.root))?;
            let reviewed = inspect_v1(&staged, env, &[work.join("candidate.sqlite")]).await?;
            if initial != hash || reviewed != report {
                return Err(Blocker::SourceChanged);
            }
            source = Some((path.to_owned(), hash));
            original = Some(reviewed);
        }
        let mut old = None;
        let mut destination = None;
        if exists {
            let backup = work.join("before.sqlite");
            let hash = files::copy(&database(&self.root, env), &backup, &[])?;
            let report =
                candidate::inspect(&backup, env, self.state.selected.generation(env)).await?;
            ready(&report)?;
            let scratch = tempfile::tempdir_in(work)?;
            let rehearsal = scratch.path().join("restore.sqlite");
            if files::copy(&backup, &rehearsal, &[])? != hash
                || candidate::inspect(&rehearsal, env, self.state.selected.generation(env)).await?
                    != report
            {
                return Err(Blocker::RecoveryRequired);
            }
            old = Some(hash);
            destination = Some(report);
        }
        let (candidate, wallet_backup) =
            candidate::build(work, env, original.as_ref(), &id).await?;
        ready(&candidate)?;
        let action = if exists {
            Action::Replace
        } else if path.is_some() {
            Action::Import
        } else {
            Action::StartEmpty
        };
        let review = Review {
            id,
            action,
            candidate,
            destination,
            recovery_sha256: old.or(wallet_backup).map(hex::encode),
            source_sha256: source.as_ref().map(|(_, hash)| hex::encode(hash)),
        };
        let candidate = files::hash(&work.join("candidate.sqlite"))?;
        Ok(Plan {
            review,
            dir,
            source,
            old,
            candidate,
            wallet_backup,
            prepared: Instant::now(),
        })
    }

    async fn commit(&mut self, plan: Plan, confirm: impl FnOnce(&Review) -> bool) -> Result<bool> {
        if !confirm(&plan.review) {
            return Ok(false);
        }
        if plan.prepared.elapsed() > Duration::from_secs(300) {
            return Err(Blocker::Expired);
        }
        self.install(plan).await?;
        self.recover(Recovery::Finish).await?;
        Ok(true)
    }

    async fn install(&mut self, plan: Plan) -> Result<()> {
        let env = plan.review.candidate.environment;
        let path = database(&self.root, env);
        let work = plan.dir.path();
        let candidate = work.join("candidate.sqlite");
        let _source = if let Some((source, hash)) = &plan.source {
            validate(source, std::slice::from_ref(&self.root))?;
            if files::hash(&work.join("source.sqlite"))? != *hash {
                return Err(Blocker::SourceChanged);
            }
            Some(files::guard(source, *hash, false)?)
        } else {
            None
        };
        let _old = match plan.old {
            Some(h) => Some(files::guard(&path, h, true)?),
            None if present(&path)? => return Err(Blocker::ExistingTarget),
            None => None,
        };
        files::closed(&path)?;
        if files::hash(&candidate)? != plan.candidate {
            return Err(Blocker::SourceChanged);
        }
        let id = plan.review.id;
        candidate::record(
            &candidate,
            &id,
            plan.source.as_ref().map(|(_, h)| *h),
            plan.old,
        )
        .await?;
        if candidate::inspect(&candidate, env, Some(&id)).await? != plan.review.candidate {
            return Err(Blocker::InvalidData);
        }
        let intent = Intent {
            id,
            env,
            old: plan.old,
            new: files::hash(&candidate)?,
            wallet_backup: plan.wallet_backup,
        };
        let _backup = intent.guard_backup(work)?;
        let _new = files::guard(&candidate, intent.new, true)?;
        if let Some((source, hash)) = &plan.source
            && files::hash(source)? != *hash
        {
            return Err(Blocker::SourceChanged);
        }
        if let Some(old) = plan.old
            && files::hash(&path)? != old
        {
            return Err(Blocker::SourceChanged);
        }
        files::sync_dir(work)?;
        files::sync_dir(work.parent().ok_or(Blocker::UnsafePath)?)?;
        let _retained = plan.dir.keep();
        self.save(State {
            pending: Some(intent),
            ..self.state.clone()
        })?;
        files::publish(&candidate, &path, plan.old.is_some())
    }

    /// Only a byte-identical installation may be completed or rolled back.
    /// A later receipt, pending journal or missing safety copy holds startup.
    pub async fn recover(&mut self, choice: Recovery) -> Result<()> {
        let Some(op) = self.state.pending.clone() else {
            return Ok(());
        };
        if choice == Recovery::Stop {
            return Err(Blocker::RecoveryRequired);
        }
        let dir = self.root.join("profile-recovery").join(&op.id);
        files::directory(&dir)?;
        let path = database(&self.root, op.env);
        files::closed(&path)?;
        let actual = if present(&path)? {
            Some(files::hash(&path)?)
        } else {
            None
        };
        let mut next = self.state.clone();
        next.pending = None;
        if actual == op.old {
            return self.save(next);
        }
        if actual != Some(op.new) {
            return Err(Blocker::RecoveryRequired);
        }
        let _installed = files::guard(&path, op.new, true)?;
        let _backup = op.guard_backup(&dir)?;
        match choice {
            Recovery::Finish => {
                ready(&candidate::inspect(&path, op.env, Some(&op.id)).await?)?;
                next.selected.install(op.env, op.id);
            }
            Recovery::Revert => {
                if let Some(old) = op.old {
                    let tmp = tempfile::tempdir_in(&dir)?;
                    let restored = tmp.path().join("verified.sqlite");
                    if files::copy(&dir.join("before.sqlite"), &restored, &[])? != old {
                        return Err(Blocker::RecoveryRequired);
                    }
                    ready(
                        &candidate::inspect(
                            &restored,
                            op.env,
                            self.state.selected.generation(op.env),
                        )
                        .await?,
                    )?;
                    if files::hash(&path)? != op.new {
                        return Err(Blocker::SourceChanged);
                    }
                    files::publish(&restored, &path, true)?;
                    if files::hash(&path)? != old {
                        return Err(Blocker::RecoveryRequired);
                    }
                } else {
                    files::publish(&path, &dir.join("quarantined.sqlite"), false)?;
                }
            }
            Recovery::Stop => unreachable!(),
        }
        self.save(next)
    }
}

impl Intent {
    fn guard_backup(&self, dir: &Path) -> Result<Option<File>> {
        if let Some(old) = self.old {
            return files::guard(&dir.join("before.sqlite"), old, false).map(Some);
        }
        if let Some(hash) = self.wallet_backup {
            return files::guard(
                &dir.join(format!("pre-wallet-{}.sqlite", self.id)),
                hash,
                false,
            )
            .map(Some);
        }
        Ok(None)
    }
}
