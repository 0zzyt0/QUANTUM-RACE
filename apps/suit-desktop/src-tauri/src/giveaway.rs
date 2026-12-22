//! Giveaway host (SQP-049). A giveaway is not bound to a live observation:
//! a stream drop changes nothing (owner decision, 2026-12-16). The host
//! closes entries on time and keeps the OBS `giveaway` view current; the
//! streamer opens, closes early, cancels and draws.
use serde::Serialize;
use sqlx::SqlitePool;
use suit_core::{Error, Result, now_millis};
use suit_giveaway::store::{self, NewGiveaway, View};

fn storage(e: sqlx::Error) -> Error {
    Error::internal(format!("Giveaway storage: {e}"))
}

#[derive(Serialize)]
pub struct Status {
    giveaway: Option<View>,
}

const ACTOR: &str = "streamer";

/// One write in its own `BEGIN IMMEDIATE`, so it waits for the chat router
/// instead of failing with BUSY.
macro_rules! write {
    ($pool:expr, |$tx:ident| $body:expr) => {{
        let mut $tx = $pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
        let out = $body;
        $tx.commit().await.map_err(storage)?;
        out
    }};
}

pub async fn status(pool: &SqlitePool) -> Result<Status> {
    let mut c = pool.acquire().await.map_err(storage)?;
    Ok(Status {
        giveaway: store::view(&mut c).await?,
    })
}

async fn current(pool: &SqlitePool) -> Result<View> {
    let mut c = pool.acquire().await.map_err(storage)?;
    store::view(&mut c)
        .await?
        .ok_or_else(|| Error::internal("giveaway vanished"))
}

pub async fn open(pool: &SqlitePool, input: NewGiveaway) -> Result<View> {
    write!(pool, |tx| store::open(&mut tx, &input, ACTOR, now_millis())
        .await?);
    current(pool).await
}

pub async fn close(pool: &SqlitePool, id: &str) -> Result<View> {
    write!(pool, |tx| store::close_now(
        &mut tx,
        id,
        ACTOR,
        now_millis()
    )
    .await?);
    current(pool).await
}

pub async fn cancel(pool: &SqlitePool, id: &str, reason: &str) -> Result<View> {
    write!(pool, |tx| store::cancel(
        &mut tx,
        id,
        reason,
        ACTOR,
        now_millis()
    )
    .await?);
    current(pool).await
}

pub async fn draw(pool: &SqlitePool, id: &str) -> Result<View> {
    write!(pool, |tx| store::draw(&mut tx, id, ACTOR, now_millis())
        .await?);
    current(pool).await
}

/// The OBS snapshot: no entrant list, and the winner only once drawn
/// (the store already guarantees it; the overlay hub checks it again).
pub fn snapshot(view: &View) -> Option<serde_json::Value> {
    let mut snapshot = serde_json::to_value(view).ok()?;
    let obj = snapshot.as_object_mut()?;
    obj.remove("entrants");
    obj.remove("cancelReason");
    Some(snapshot)
}

async fn tick(pool: &SqlitePool) -> Result<Option<View>> {
    let due = {
        let mut c = pool.acquire().await.map_err(storage)?;
        store::active(&mut c)
            .await?
            .is_some_and(|g| g.state == store::State::Open && now_millis() >= g.closes_at)
    };
    if due {
        write!(pool, |tx| store::close_due(&mut tx, now_millis()).await?);
    }
    let mut c = pool.acquire().await.map_err(storage)?;
    store::view(&mut c).await
}

pub async fn run(app: tauri::AppHandle) {
    use tauri::Manager;
    let mut last = None;
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        let state = app.state::<crate::state::AppState>();
        let Some(db) = state.database() else { continue };
        match tick(&db.pool).await {
            Ok(Some(view)) => {
                let Some(snapshot) = snapshot(&view) else {
                    continue;
                };
                if last.as_ref() != Some(&snapshot) {
                    state
                        .overlay
                        .hub
                        .publish_snapshot(suit_overlay::View::Giveaway, snapshot.clone());
                    last = Some(snapshot);
                }
            }
            Ok(None) => {}
            Err(e) => tracing::warn!(code=?e.code, "Giveaway tick failed; retrying"),
        }
    }
}
