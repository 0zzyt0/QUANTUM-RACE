//! A Quiz belongs to exactly one verified live observation. An orphaned
//! round (including after a restart) must be refunded, never resumed.
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use suit_commands::LiveWindow;
use suit_core::{Error, ErrorCode, Result, now_millis};
use suit_games::quiz::{self, Config, End, View};
use tauri::State;
use tokio::sync::Mutex;

use crate::state::AppState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum QuizVisualEffect {
    #[default]
    Pixelated,
    Distorted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuizTvVisualSettings {
    pub enabled: bool,
    pub effect: QuizVisualEffect,
    pub every_n: u8,
}

impl Default for QuizTvVisualSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            effect: QuizVisualEffect::Pixelated,
            every_n: 5,
        }
    }
}

impl QuizTvVisualSettings {
    pub fn normalized(mut self) -> Self {
        self.every_n = self.every_n.clamp(1, 10);
        self
    }
}

#[derive(Default)]
pub struct QuizHost {
    active: Mutex<Option<(String, u64)>>,
    tv_visual: Mutex<QuizTvVisualSettings>,
}
#[derive(Serialize)]
pub struct Status {
    live: bool,
    quiz: Option<View>,
}

type Gate<'a> = &'a (dyn Fn() -> LiveWindow + Sync);

fn storage(e: sqlx::Error) -> Error {
    Error::internal(format!("Quiz storage: {e}"))
}
fn offline() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "Quiz requires a live stream",
    )
}

impl QuizHost {
    pub async fn visual_settings(&self) -> QuizTvVisualSettings {
        self.tv_visual.lock().await.clone()
    }

    pub async fn set_visual_settings(&self, next: QuizTvVisualSettings) -> QuizTvVisualSettings {
        let clean = next.normalized();
        let mut guard = self.tv_visual.lock().await;
        *guard = clean.clone();
        clean
    }

    pub async fn status(&self, pool: &SqlitePool, live: Gate<'_>) -> Result<Status> {
        let mut c = pool.acquire().await.map_err(storage)?;
        Ok(Status {
            quiz: quiz::info(&mut c, now_millis()).await?,
            live: live().is_open(),
        })
    }

    pub async fn open(
        &self,
        pool: &SqlitePool,
        live: Gate<'_>,
        config: Config,
        bank: &str,
    ) -> Result<View> {
        let mut guard = self.active.lock().await;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
        let observation = live().quiz_observation().ok_or_else(offline)?;
        let view = quiz::open(&mut tx, config, bank, observation, now_millis()).await?;
        if live().quiz_observation() != Some(observation) {
            return Err(offline());
        }
        tx.commit().await.map_err(storage)?;
        *guard = Some((view.id.clone(), observation.generation));
        Ok(view)
    }

    pub async fn cancel(&self, pool: &SqlitePool, id: &str) -> Result<View> {
        let mut guard = self.active.lock().await;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
        let view = quiz::cancel(&mut tx, id, End::Owner, now_millis()).await?;
        tx.commit().await.map_err(storage)?;
        *guard = None;
        Ok(view)
    }

    async fn step(&self, pool: &SqlitePool, live: Gate<'_>) -> Result<Option<View>> {
        let mut guard = self.active.lock().await;
        let binding = guard
            .as_ref()
            .map(|(id, generation)| (id.as_str(), *generation));
        let view = quiz::guarded_step(pool, binding, || live().generation(), now_millis).await?;
        if view.as_ref().is_none_or(|v| !v.phase.active()) {
            *guard = None;
        }
        Ok(view)
    }
}

fn require_main(window: &tauri::WebviewWindow) -> Result<()> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Quiz settings require the main window",
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn quiz_get_visual_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<QuizTvVisualSettings> {
    require_main(&window)?;
    Ok(state.quiz.visual_settings().await)
}

#[tauri::command]
pub async fn quiz_set_visual_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    settings: QuizTvVisualSettings,
) -> Result<QuizTvVisualSettings> {
    require_main(&window)?;
    Ok(state.quiz.set_visual_settings(settings).await)
}

pub async fn run(app: tauri::AppHandle) {
    use tauri::Manager;
    let mut last = None;
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let state = app.state::<crate::state::AppState>();
        let Some(db) = state.database() else { continue };
        match state.quiz.step(&db.pool, &|| state.twitch.live_now()).await {
            Ok(Some(view)) => {
                crate::diag::game_view("quiz", &view);
                let cancelled = view.phase == quiz::Phase::Cancelled;
                let Ok(mut snapshot) = serde_json::to_value(view) else {
                    continue;
                };
                // The shared minigame overlay has no cancelled phase.
                if cancelled {
                    snapshot["phase"] = serde_json::json!("idle");
                }
                let tv_visual = state.quiz.visual_settings().await;
                if let Ok(tv_val) = serde_json::to_value(&tv_visual) {
                    snapshot["tvVisual"] = tv_val;
                }
                if last.as_ref() != Some(&snapshot) {
                    state
                        .overlay
                        .hub
                        .publish_snapshot(suit_overlay::View::Quiz, snapshot.clone());
                    last = Some(snapshot);
                }
            }
            Ok(None) => {}
            Err(e) => tracing::warn!(code=?e.code,"Quiz step failed; retrying"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stores_and_clamps_quiz_tv_visual_settings() {
        let host = QuizHost::default();
        let initial = host.visual_settings().await;
        assert!(initial.enabled);
        assert_eq!(initial.effect, QuizVisualEffect::Pixelated);
        assert_eq!(initial.every_n, 5);

        let updated = host
            .set_visual_settings(QuizTvVisualSettings {
                enabled: true,
                effect: QuizVisualEffect::Distorted,
                every_n: 99,
            })
            .await;
        assert_eq!(updated.effect, QuizVisualEffect::Distorted);
        assert_eq!(updated.every_n, 10);
        assert_eq!(host.visual_settings().await, updated);
    }
}
