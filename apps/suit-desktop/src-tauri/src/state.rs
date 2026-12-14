use std::path::PathBuf;

use suit_core::{DataEnvironment, Error};
use suit_db::{Database, OpenOptions, open_database};
use tauri::Manager;
use tokio::sync::{OnceCell, RwLock};

/// Process-wide state: the open database, or why it could not be opened.
pub struct AppState {
    pub data_dir: PathBuf,
    pub environment: DataEnvironment,
    db: OnceCell<Database>,
    open_error: RwLock<Option<Error>>,
}

impl AppState {
    pub fn new(data_dir: PathBuf, environment: DataEnvironment) -> Self {
        Self {
            data_dir,
            environment,
            db: OnceCell::new(),
            open_error: RwLock::new(None),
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
        match open_database(OpenOptions::new(self.db_path(), self.environment)).await {
            Ok(db) => {
                tracing::info!(applied = ?db.applied_migrations, "database ready");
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

    pub async fn open_error(&self) -> Option<Error> {
        self.open_error.read().await.clone()
    }
}

/// `SUIT_DATA_DIR` overrides the location (development and tests).
pub fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if let Ok(dir) = std::env::var("SUIT_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    Ok(app.path().app_data_dir()?.join("data"))
}

/// Demo until the production switch exists in Settings (SQP backlog):
/// nothing in this build should ever write production data by accident.
pub fn environment_from_env() -> DataEnvironment {
    match std::env::var("SUIT_ENV").as_deref() {
        Ok("production") => DataEnvironment::Production,
        _ => DataEnvironment::Demo,
    }
}
