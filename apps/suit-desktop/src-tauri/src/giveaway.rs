//! Giveaway host (SQP-049). A giveaway is not bound to a live observation:
//! a stream drop changes nothing (owner decision, 2026-12-16). The host
//! closes entries on time and keeps the OBS `giveaway` view current; the
//! streamer opens, closes early, cancels and draws.
use serde::Serialize;
use sqlx::SqlitePool;
use suit_core::{Error, Result, now_millis};
use suit_giveaway::store::{self, Entrant, NewGiveaway, View};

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

/// The OBS snapshot. The winner only once drawn (the store already
/// guarantees it; the overlay hub checks it again). The entrant list is the
/// one the draw counted, also only once drawn (SQP-057): names and weights
/// for the roulette, never user ids; before that, no list at all.
pub fn snapshot(view: &View, drawn: &[Entrant]) -> Option<serde_json::Value> {
    let mut snapshot = serde_json::to_value(view).ok()?;
    let obj = snapshot.as_object_mut()?;
    obj.remove("entrants");
    obj.remove("cancelReason");
    if view.state == store::State::Drawn && !drawn.is_empty() {
        obj.insert("entrants".into(), serde_json::to_value(drawn).ok()?);
    }
    Some(snapshot)
}

async fn tick(pool: &SqlitePool) -> Result<Option<(View, Vec<Entrant>)>> {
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
    let Some(view) = store::view(&mut c).await? else {
        return Ok(None);
    };
    let drawn = store::drawn_entrants(&mut c, &view.id).await?;
    Ok(Some((view, drawn)))
}

pub async fn run(app: tauri::AppHandle) {
    use tauri::Manager;
    let mut last = None;
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        let state = app.state::<crate::state::AppState>();
        let Some(db) = state.database() else { continue };
        match tick(&db.pool).await {
            Ok(Some((view, drawn))) => {
                crate::diag::game_view("giveaway", &view);
                let Some(snapshot) = snapshot(&view, &drawn) else {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn view(state: store::State) -> View {
        View {
            id: "g".into(),
            name: "Sorteo".into(),
            state,
            is_public: false,
            prize_label: "Premio".into(),
            opens_at_ms: 0,
            closes_at_ms: 1,
            participant_count: 2,
            total_weight: 9,
            entry_command: "!registrar",
            winner_display_name: (state == store::State::Drawn).then(|| "Ana".into()),
            winner_weight: (state == store::State::Drawn).then_some(5),
            excluded_count: None,
            cancel_reason: Some("internal".into()),
            entrants: vec![Entrant {
                display_name: "Console".into(),
                weight: 1,
            }],
        }
    }

    fn drawn() -> Vec<Entrant> {
        vec![
            Entrant {
                display_name: "Ana".into(),
                weight: 5,
            },
            Entrant {
                display_name: "Bea".into(),
                weight: 4,
            },
        ]
    }

    #[test]
    fn the_snapshot_lists_the_drawn_entrants_only_once_drawn() {
        for state in [store::State::Open, store::State::Closed] {
            let s = snapshot(&view(state), &drawn()).unwrap();
            assert!(s.get("entrants").is_none(), "{state:?}");
            assert!(s.get("cancelReason").is_none());
        }
        let s = snapshot(&view(store::State::Drawn), &drawn()).unwrap();
        assert_eq!(
            s["entrants"],
            serde_json::json!([
                {"displayName": "Ana", "weight": 5},
                {"displayName": "Bea", "weight": 4},
            ])
        );
        assert!(s.get("cancelReason").is_none());
        // No list from the draw: no list at all, not the console's.
        let s = snapshot(&view(store::State::Drawn), &[]).unwrap();
        assert!(s.get("entrants").is_none());
    }
}
