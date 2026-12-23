//! DataHack host (SQP-048). Like the Quiz, a game belongs to exactly
//! one verified live observation: an orphaned game (stream drop, restart)
//! is cancelled and refunded, never resumed.
use serde::Serialize;
use sqlx::SqlitePool;
use suit_commands::LiveWindow;
use suit_core::{Error, ErrorCode, Result, now_millis};
use suit_games::datahack::{self, Config, View};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct DataHackHost(Mutex<Option<(String, u64)>>);

#[derive(Serialize)]
pub struct Status {
    live: bool,
    datahack: Option<View>,
}

type Gate<'a> = &'a (dyn Fn() -> LiveWindow + Sync);

fn storage(e: sqlx::Error) -> Error {
    Error::internal(format!("DataHack storage: {e}"))
}

fn offline() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "DataHack requires a live stream",
    )
}

impl DataHackHost {
    pub async fn status(&self, pool: &SqlitePool, live: Gate<'_>) -> Result<Status> {
        let mut c = pool.acquire().await.map_err(storage)?;
        Ok(Status {
            datahack: datahack::info(&mut c, now_millis()).await?,
            live: live().is_open(),
        })
    }

    pub async fn open(
        &self,
        pool: &SqlitePool,
        live: Gate<'_>,
        config: Config,
        source: datahack::Source,
    ) -> Result<View> {
        let mut guard = self.0.lock().await;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
        let observation = live().quiz_observation().ok_or_else(offline)?;
        let view = datahack::open(&mut tx, config, source, observation, now_millis()).await?;
        if live().quiz_observation() != Some(observation) {
            return Err(offline());
        }
        tx.commit().await.map_err(storage)?;
        *guard = Some((view.id.clone(), observation.generation));
        Ok(view)
    }

    pub async fn cancel(&self, pool: &SqlitePool, id: &str) -> Result<View> {
        let mut guard = self.0.lock().await;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
        let view = datahack::cancel(&mut tx, id, now_millis()).await?;
        tx.commit().await.map_err(storage)?;
        *guard = None;
        Ok(view)
    }

    async fn step(&self, pool: &SqlitePool, live: Gate<'_>) -> Result<Option<View>> {
        let mut guard = self.0.lock().await;
        let binding = guard
            .as_ref()
            .map(|(id, generation)| (id.as_str(), *generation));
        let view =
            datahack::guarded_step(pool, binding, || live().generation(), now_millis).await?;
        if view.as_ref().is_none_or(|v| !v.phase.active()) {
            *guard = None;
        }
        Ok(view)
    }
}

/// The OBS snapshot of `view`: the shared overlay has no cancelled phase.
pub fn snapshot(view: &View) -> Option<serde_json::Value> {
    if view.phase == datahack::Phase::Cancelled {
        return Some(serde_json::json!({
            "phase":"idle", "participantCount":0, "maskedPattern":"", "wildcardsUsed":0
        }));
    }
    serde_json::to_value(view).ok()
}

pub async fn run(app: tauri::AppHandle) {
    use tauri::Manager;
    let mut last = None;
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let state = app.state::<crate::state::AppState>();
        let Some(db) = state.database() else { continue };
        match state
            .datahack
            .step(&db.pool, &|| state.twitch.live_now())
            .await
        {
            Ok(Some(view)) => {
                crate::diag::game_view("datahack", &view);
                let Some(snapshot) = snapshot(&view) else {
                    continue;
                };
                if last.as_ref() != Some(&snapshot) {
                    state
                        .overlay
                        .hub
                        .publish_snapshot(suit_overlay::View::Datahack, snapshot.clone());
                    last = Some(snapshot);
                }
            }
            Ok(None) => {}
            Err(e) => tracing::warn!(code=?e.code, "DataHack step failed; retrying"),
        }
    }
}
