use super::*;
use rusqlite::Connection;

const RECEIPT: &str =
    "INSERT INTO twitch_event_receipts VALUES ('new','chat.test',NULL,'applied',123,123)";

fn source(path: &Path, env: DataEnvironment) {
    let c = Connection::open(path).unwrap();
    c.execute_batch("CREATE TABLE database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)").unwrap();
    for m in &suit_db::MIGRATIONS[..26] {
        c.execute_batch(m.sql).unwrap();
        c.execute("INSERT INTO database_migrations VALUES (?,1)", [m.id])
            .unwrap();
    }
    c.execute(
        "INSERT INTO application_settings VALUES ('environment',?,1)",
        [env.as_json()],
    )
    .unwrap();
}

fn execute(path: &Path, sql: &str) {
    Connection::open(path).unwrap().execute_batch(sql).unwrap();
}

struct Fixture {
    _dir: TempDir,
    root: PathBuf,
    src: PathBuf,
    target: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("suit");
        let src = dir.path().join("legacy.sqlite");
        source(&src, Demo);
        let target = database(&root, Demo);
        Self {
            _dir: dir,
            root,
            src,
            target,
        }
    }
    fn start(&self) -> Maintenance {
        Maintenance::start(&self.root).unwrap()
    }
    async fn seed(&self) -> Maintenance {
        let mut m = self.start();
        assert!(
            m.import(&self.src, Demo, |r| r.action == Action::Import)
                .await
                .unwrap()
        );
        m
    }
}

#[tokio::test]
async fn consent_expiry_cancel_and_exclusive_start() {
    let f = Fixture::new();
    let mut m = f.start();
    assert!(matches!(Maintenance::start(&f.root), Err(Blocker::Busy)));
    assert!(!m.import(&f.src, Demo, |_| false).await.unwrap());
    let mut plan = m.prepare(Some(&f.src), Demo).await.unwrap();
    plan.prepared -= Duration::from_secs(301);
    assert_eq!(m.commit(plan, |_| true).await, Err(Blocker::Expired));
    assert!(!f.target.exists());
    assert_eq!(m.selected(), Ok(Demo));
}

#[tokio::test]
async fn empty_wallet_and_round_trip_keep_independent_generations() {
    let f = Fixture::new();
    let mut m = f.seed().await;
    let demo = m.generation().unwrap().unwrap().to_owned();
    let before = fs::read(&f.target).unwrap();
    let mut id = String::new();
    assert!(
        m.start_empty(|r| {
            assert_eq!(r.action, Action::StartEmpty);
            assert!(r.candidate.wallet_since.is_some());
            assert_eq!(r.candidate.wallet_tickets, 0);
            id = r.id.clone();
            true
        })
        .await
        .unwrap()
    );
    let db = Connection::open(database(&f.root, Production)).unwrap();
    let receipts: i64 = db
        .query_row("SELECT count(*) FROM audit_logs", [], |row| row.get(0))
        .unwrap();
    assert_eq!(receipts, 2);
    let digest:String=db.query_row("SELECT json_extract(payload_json,'$.sha256') FROM audit_logs WHERE action='wallet.production_activated'",[],|r|r.get(0)).unwrap();
    assert_eq!(
        digest,
        hex::encode(
            files::hash(
                &m.root
                    .join(format!("profile-recovery/{id}/pre-wallet-{id}.sqlite"))
            )
            .unwrap()
        )
    );
    drop(db);
    assert_eq!(
        m.start_empty(|_| panic!()).await,
        Err(Blocker::ExistingTarget)
    );
    assert!(m.switch(Demo, |_| true).await.unwrap());
    assert_eq!(m.generation().unwrap(), Some(demo.as_str()));
    assert_eq!(fs::read(&f.target).unwrap(), before);
    assert!(m.switch(Production, |_| true).await.unwrap());
    drop(m);
    let m = f.start();
    assert_eq!(m.selected(), Ok(Production));
    assert_eq!(m.generation().unwrap(), Some(id.as_str()));
    fs::rename(database(&f.root, Production), f.root.join("missing")).unwrap();
    assert_eq!(m.selected(), Err(Blocker::MissingTarget));
}

#[tokio::test]
async fn recovery_after_swap_preserves_credit_history_and_is_idempotent() {
    for choice in [Recovery::Finish, Recovery::Revert] {
        let f = Fixture::new();
        let mut m = f.seed().await;
        let old = fs::read(&f.target).unwrap();
        execute(&f.src, RECEIPT);
        let before = fs::read(&f.src).unwrap();
        let plan = m.prepare(Some(&f.src), Demo).await.unwrap();
        assert_eq!(plan.review.action, Action::Replace);
        let backup = plan.dir.path().join("before.sqlite");
        assert_eq!(fs::read(&backup).unwrap(), old);
        m.install(plan).await.unwrap();
        drop(m);
        let mut m = f.start();
        assert_eq!(m.selected(), Err(Blocker::RecoveryRequired));
        assert_eq!(
            m.recover(Recovery::Stop).await,
            Err(Blocker::RecoveryRequired)
        );
        m.recover(choice).await.unwrap();
        let after = fs::read(&f.target).unwrap();
        assert_eq!(after == old, choice == Recovery::Revert);
        assert_eq!(fs::read(&backup).unwrap(), old);
        assert_eq!(fs::read(&f.src).unwrap(), before);
        m.recover(Recovery::Revert).await.unwrap();
        assert_eq!(fs::read(&f.target).unwrap(), after);
        let c = Connection::open(&f.target).unwrap();
        let n: i64 = c
            .query_row(
                "SELECT count(*) FROM audit_logs WHERE action='suit.profile.installed'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 1);
        let n: i64 = c
            .query_row("SELECT count(*) FROM twitch_event_receipts", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(n, i64::from(choice == Recovery::Finish));
    }
}

#[tokio::test]
async fn new_target_quarantine_and_pre_swap_interruption() {
    let f = Fixture::new();
    let mut m = f.seed().await;
    let plan = m.prepare(None, Production).await.unwrap();
    let work = plan.dir.path().to_owned();
    m.install(plan).await.unwrap();
    let pending = m.state.clone();
    m.recover(Recovery::Revert).await.unwrap();
    assert_eq!(m.selected(), Ok(Demo));
    assert!(work.join("quarantined.sqlite").exists());
    assert!(!database(&m.root, Production).exists());
    m.save(pending).unwrap();
    drop(m);
    let mut m = f.start();
    m.recover(Recovery::Finish).await.unwrap();
    assert_eq!(m.selected(), Ok(Demo));
    assert!(!database(&m.root, Production).exists());
}

#[tokio::test]
async fn receipt_only_drift_or_backup_change_invalidates_review() {
    for index in 0..4 {
        let f = Fixture::new();
        let mut m = f.seed().await;
        let plan = m.prepare(Some(&f.src), Demo).await.unwrap();
        let file = [
            f.src.clone(),
            f.target.clone(),
            plan.dir.path().join("before.sqlite"),
            plan.dir.path().join("candidate.sqlite"),
        ][index]
            .clone();
        execute(&file, RECEIPT);
        let old = fs::read(&f.target).unwrap();
        assert_eq!(m.commit(plan, |_| true).await, Err(Blocker::SourceChanged));
        assert_eq!(fs::read(&f.target).unwrap(), old);
        assert!(m.pending().is_none());
    }
}

#[tokio::test]
async fn divergent_or_unrestorable_publication_never_rolls_back() {
    for corrupt in [false, true] {
        let f = Fixture::new();
        let mut m = f.seed().await;
        let plan = m.prepare(Some(&f.src), Demo).await.unwrap();
        let backup = plan.dir.path().join("before.sqlite");
        m.install(plan).await.unwrap();
        if corrupt {
            fs::write(backup, b"broken").unwrap()
        } else {
            execute(&f.target, RECEIPT)
        }
        let old = fs::read(&f.target).unwrap();
        for choice in [Recovery::Finish, Recovery::Revert] {
            assert!(m.recover(choice).await.is_err());
            assert_eq!(fs::read(&f.target).unwrap(), old);
            assert_eq!(m.selected(), Err(Blocker::RecoveryRequired));
        }
    }
}

#[tokio::test]
async fn pending_production_blocks_empty_after_restart_and_legacy_needs_v1() {
    let f = Fixture::new();
    let mut m = f.seed().await;
    let prod = f.src.with_extension("prod");
    source(&prod, Production);
    assert_eq!(
        m.import(&prod, Production, |_| panic!()).await,
        Err(Blocker::LegacyWallet)
    );
    execute(
        &prod,
        r#"INSERT INTO application_settings VALUES ('coin_round_v1','{"id":"test","state":"open"}',1)"#,
    );
    assert_eq!(m.diagnose(&prod, Production).await.unwrap().pending.coin, 1);
    drop(m);
    assert_eq!(
        f.start().start_empty(|_| panic!()).await,
        Err(Blocker::InconsistentState)
    );
}

#[tokio::test]
async fn sidecars_unknown_state_and_unexpected_target_fail_closed() {
    let f = Fixture::new();
    let mut m = f.start();
    let plan = m.prepare(Some(&f.src), Demo).await.unwrap();
    fs::write(&f.target, b"external").unwrap();
    assert_eq!(m.commit(plan, |_| true).await, Err(Blocker::ExistingTarget));
    assert_eq!(fs::read(&f.target).unwrap(), b"external");
    drop(m);
    let f = Fixture::new();
    let mut m = f.seed().await;
    fs::write(f.target.with_extension("sqlite-wal"), b"uncommitted").unwrap();
    assert_eq!(
        m.import(&f.src, Demo, |_| panic!()).await,
        Err(Blocker::Busy)
    );
    drop(m);
    fs::write(f.root.join("profile.json"), b"{}").unwrap();
    assert!(matches!(
        Maintenance::start(&f.root),
        Err(Blocker::RecoveryRequired)
    ));
}

#[cfg(windows)]
#[tokio::test]
async fn windows_denies_cutover_with_open_writer() {
    let f = Fixture::new();
    let mut m = f.seed().await;
    for file in [&f.src, &f.target] {
        let plan = m.prepare(Some(&f.src), Demo).await.unwrap();
        let _writer = File::options().write(true).open(file).unwrap();
        assert_eq!(m.commit(plan, |_| true).await, Err(Blocker::Busy));
        assert!(m.pending().is_none());
    }
}

#[tokio::test]
async fn both_open_and_closed_undrawn_giveaways_stop_replacement() {
    let f = Fixture::new();
    let mut m = f.seed().await;
    execute(
        &f.target,
        "INSERT INTO suit_giveaways VALUES('g','test',1,'open','reward',1,10,'owner',1,1,NULL)",
    );
    for state in ["open", "closed"] {
        if state == "closed" {
            execute(
                &f.target,
                "UPDATE suit_giveaways SET state='closed',updated_at=10",
            );
        }
        assert_eq!(
            m.import(&f.src, Demo, |_| panic!()).await,
            Err(Blocker::Giveaway)
        );
    }
}

#[tokio::test]
async fn refuses_v1_injection_and_unwritable_staging() {
    let f = Fixture::new();
    let mut m = f.start();
    fs::write(f.root.join("profile-recovery"), b"occupied").unwrap();
    assert_eq!(
        m.import(&f.src, Demo, |_| panic!()).await,
        Err(Blocker::NeedsBackup)
    );
    assert!(!f.target.exists());
    execute(
        &f.src,
        "INSERT INTO application_settings VALUES ('suit_profile_installed','null',1)",
    );
    assert_eq!(
        m.diagnose(&f.src, Demo).await,
        Err(Blocker::UnexpectedSchema)
    );
}

#[tokio::test]
async fn switch_and_replacement_refuse_a_different_generation() {
    let f = Fixture::new();
    let mut m = f.seed().await;
    m.start_empty(|_| true).await.unwrap();
    let other = Fixture::new();
    drop(other.seed().await);
    fs::copy(&other.target, &f.target).unwrap();
    assert_eq!(
        m.switch(Demo, |_| panic!()).await,
        Err(Blocker::RecoveryRequired)
    );
    assert_eq!(
        m.import(&f.src, Demo, |_| panic!()).await,
        Err(Blocker::RecoveryRequired)
    );
    assert_eq!(m.selected(), Ok(Production));
}
