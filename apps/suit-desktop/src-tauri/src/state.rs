use std::path::PathBuf;

use suit_core::{DataEnvironment, Error};
use suit_db::{Database, OpenOptions, open_database};
use tauri::Manager;
use tokio::sync::{Mutex, OnceCell, RwLock};

/// Process-wide state: the open database, or why it could not be opened.
pub struct AppState {
    pub data_dir: PathBuf,
    pub environment: DataEnvironment,
    generation: Option<uuid::Uuid>,
    require_existing: bool,
    db: OnceCell<Database>,
    open_error: RwLock<Option<Error>>,
    /// Serializes open attempts: two must never touch the file at once.
    opening: Mutex<()>,
    /// Twitch config, account pairing and live chat for this profile.
    pub twitch: crate::twitch::TwitchHub,
    /// Discord webhook settings and announcements for this profile (SQP-060).
    pub discord: crate::discord::DiscordHub,
    /// The OBS overlay server for this profile (SQP-016).
    pub overlay: crate::overlay::OverlayRuntime,
    /// Live OBS giveaway banner config & publisher (SQP-068).
    pub banner: crate::banner::BannerHub,
    /// Explicit streamer launch trigger for the OBS giveaway roulette (SQP-084).
    pub giveaway_roulette: crate::giveaway::RouletteLaunchState,
    /// Cara o Cruz rounds (SQP-028).
    pub coin: crate::coin::CoinHost,
    /// Live Quiz (SQP-034).
    pub quiz: crate::quiz::QuizHost,
    pub mining: crate::mining::MiningHost,
    pub datahack: crate::datahack::DataHackHost,
    /// Quantum Race (SQP-032).
    pub race: crate::race::RaceHost,
}

impl AppState {
    #[cfg(test)]
    pub fn new(data_dir: PathBuf, environment: DataEnvironment, overlay_dir: PathBuf) -> Self {
        Self::for_profile(data_dir, environment, overlay_dir, None, false)
    }

    pub fn for_profile(
        data_dir: PathBuf,
        environment: DataEnvironment,
        overlay_dir: PathBuf,
        generation: Option<uuid::Uuid>,
        require_existing: bool,
    ) -> Self {
        let connections = generation
            .map(|id| data_dir.join("connections").join(id.to_string()))
            .unwrap_or_else(|| data_dir.clone());
        // Accepted `!turbo` go from the chat router to the race host.
        let (turbo_tx, turbo_rx) = tokio::sync::mpsc::unbounded_channel();
        let overlay = crate::overlay::OverlayRuntime::for_profile(
            &data_dir,
            environment,
            overlay_dir,
            &connections,
        );
        let banner = crate::banner::BannerHub::for_profile(
            &data_dir,
            environment,
            overlay.hub.clone(),
            overlay.banner_images.clone(),
        );
        // Twitch alerts go to the OBS alerts page (SQP-036).
        let alerts = crate::alerts::AlertPublisher::new(overlay.hub.clone());
        let music = overlay.music.clone();
        let discord =
            crate::discord::DiscordHub::for_profile(connections.clone(), environment, generation);
        Self {
            generation,
            require_existing,
            twitch: crate::twitch::TwitchHub::with_alerts(
                connections,
                environment,
                alerts,
                generation,
                Some(discord.clone()),
            )
            .with_turbo(turbo_tx),
            discord,
            overlay,
            banner,
            giveaway_roulette: crate::giveaway::RouletteLaunchState::default(),
            coin: crate::coin::CoinHost::default(),
            quiz: crate::quiz::QuizHost::default(),
            mining: crate::mining::MiningHost::default(),
            datahack: crate::datahack::DataHackHost::default(),
            race: crate::race::RaceHost::new(turbo_rx).with_music(music),
            data_dir,
            environment,
            db: OnceCell::new(),
            open_error: RwLock::new(None),
            opening: Mutex::new(()),
        }
    }

    /// SUIT keeps its own files and never opens QUANTUM PLAY v1 data in place (ADR-0023 §3).
    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join(match self.environment {
            DataEnvironment::Demo => "suit.demo.sqlite",
            DataEnvironment::Production => "suit.sqlite",
        })
    }

    pub async fn open(&self) {
        let _guard = self.opening.lock().await;
        if self.db.get().is_some() {
            return;
        }
        if self.require_existing && !self.db_path().is_file() {
            *self.open_error.write().await = Some(Error::integrity("missing profile"));
            return;
        }
        match open_database(OpenOptions::new(self.db_path(), self.environment)).await {
            Ok(db) => {
                let expected = self.generation.map(|id| id.to_string());
                let bound = match db.pool.acquire().await {
                    Ok(mut conn) => {
                        suit_import::maintenance::check_binding(&mut conn, expected.as_deref())
                            .await
                            .is_ok()
                    }
                    Err(_) => false,
                };
                if !bound {
                    db.pool.close().await;
                    *self.open_error.write().await =
                        Some(Error::integrity("profile binding mismatch"));
                    return;
                }
                tracing::info!(applied = ?db.applied_migrations, "database ready");
                // A new file gets the SUIT reward rules (1 Ticket = 1000 QC, unified QC).
                if let Err(e) = seed_rules(&db).await {
                    tracing::error!(error = %e, "reward rules could not be seeded");
                    *self.open_error.write().await = Some(e);
                    return;
                }
                let _ = self.db.set(db);
            }
            Err(e) => {
                tracing::error!(error = %e, "database refused to open");
                *self.open_error.write().await = Some(e);
            }
        }
    }

    pub fn database(&self) -> Option<&Database> {
        self.db.get()
    }

    pub fn generation(&self) -> Option<uuid::Uuid> {
        self.generation
    }

    /// After a failed open: clear the error so the status reads `opening`
    /// again. Returns false if the database is already open.
    pub async fn reset_for_retry(&self) -> bool {
        if self.db.get().is_some() {
            return false;
        }
        *self.open_error.write().await = None;
        true
    }

    pub async fn open_error(&self) -> Option<Error> {
        self.open_error.read().await.clone()
    }
}

async fn seed_rules(db: &Database) -> Result<(), Error> {
    let mut conn = db
        .pool
        .acquire()
        .await
        .map_err(|e| Error::internal(format!("database error: {e}")))?;
    suit_economy::ensure_rules(&mut conn, suit_core::now_millis()).await?;
    Ok(())
}

/// `SUIT_DATA_DIR` overrides the location (development and tests).
pub fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if let Ok(dir) = std::env::var("SUIT_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    Ok(app.path().app_data_dir()?.join("data"))
}

/// Development override for isolated test directories only.
pub fn environment_from_env() -> DataEnvironment {
    match std::env::var("SUIT_ENV").as_deref() {
        Ok("production") => DataEnvironment::Production,
        _ => DataEnvironment::Demo,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn retry_reopens_after_the_cause_is_fixed() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(
            dir.path().to_path_buf(),
            DataEnvironment::Production,
            dir.path().join("no-overlay"),
        );
        // A demo file in the production slot: refused.
        let demo = open_database(OpenOptions::new(state.db_path(), DataEnvironment::Demo))
            .await
            .unwrap();
        demo.pool.close().await;
        state.open().await;
        assert!(state.database().is_none());
        assert!(state.open_error().await.is_some());

        // Still broken: a retry fails again and keeps the error.
        assert!(state.reset_for_retry().await);
        state.open().await;
        assert!(state.open_error().await.is_some());

        // The streamer moves the wrong file away, then retries.
        std::fs::rename(state.db_path(), dir.path().join("moved.sqlite")).unwrap();
        for ext in ["-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{ext}", state.db_path().display()));
        }
        assert!(state.reset_for_retry().await);
        assert!(state.open_error().await.is_none(), "status reads `opening`");
        state.open().await;
        assert!(state.database().is_some());
        assert!(!state.reset_for_retry().await, "nothing to retry once open");
    }
}
