//! Cara o Cruz host (SQP-028): runs the `suit-games` Coin engine for the
//! desktop.
//!
//! * A round opens only while the stream is live, and it is bound to that
//!   live observation (one [`LiveWindow`] generation).
//! * If that observation ends before the round settles (offline, or a
//!   reconnect into a new generation), the round is cancelled as
//!   [`CoinEnd::Offline`] and nobody is paid (owner decision, 2026-12-16:
//!   a stream drop cancels the game). A round found open at app start is
//!   cancelled the same way: its observation cannot be proven.
//! * Otherwise the round settles at its closing time ([`tick_coin`]).
//!
//! Chat votes (`!cara` / `!cruz`) go through `suit_commands::Router`.

use std::time::Duration;

use serde::Serialize;
use sqlx::SqlitePool;
use suit_commands::LiveWindow;
use suit_core::{Error, ErrorCode, Millis, Result};
use suit_games::{CoinEnd, CoinState, CoinView, RewardKind};
use tokio::sync::Mutex;

/// How often the host checks the round and refreshes the overlay.
pub const STEP: Duration = Duration::from_millis(500);

/// What the Coin page shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoinStatus {
    /// The open round, or the last one that ended.
    pub round: Option<CoinView>,
    /// Whether a round may be opened now.
    pub live: bool,
    pub server_now: Millis,
}

/// The round id and the live generation it opened in.
type Binding = Option<(String, u64)>;

#[derive(Default)]
pub struct CoinHost {
    /// Held across every open, cancel and step, so a step never sees a
    /// round before its binding is recorded.
    bound: Mutex<Binding>,
}

fn storage(e: sqlx::Error) -> Error {
    Error::internal(format!("database error: {e}"))
}

pub fn offline() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "rounds open only while the stream is live",
    )
    .with_details(serde_json::json!({ "reason": "offline" }))
}

impl CoinHost {
    pub async fn status(
        &self,
        pool: &SqlitePool,
        live: &(dyn Fn() -> LiveWindow + Sync),
        now: Millis,
    ) -> Result<CoinStatus> {
        let mut c = pool.acquire().await.map_err(storage)?;
        Ok(CoinStatus {
            round: suit_games::coin_info(&mut c).await?,
            live: live().is_open(),
            server_now: now,
        })
    }

    pub async fn open(
        &self,
        pool: &SqlitePool,
        live: &(dyn Fn() -> LiveWindow + Sync),
        kind: RewardKind,
        amount: i64,
        seconds: i64,
        now: Millis,
    ) -> Result<CoinView> {
        let mut bound = self.bound.lock().await;
        let mut c = pool.acquire().await.map_err(storage)?;
        // Read after every wait: the observation the round belongs to.
        let generation = live().generation().ok_or_else(offline)?;
        let view = suit_games::open_coin(&mut c, kind, amount, seconds, now).await?;
        *bound = Some((view.id.clone(), generation));
        Ok(view)
    }

    /// The streamer cancels the round `id` (never a newer one).
    pub async fn cancel(&self, pool: &SqlitePool, id: &str, now: Millis) -> Result<CoinView> {
        let _bound = self.bound.lock().await;
        let mut c = pool.acquire().await.map_err(storage)?;
        suit_games::cancel_coin(&mut c, id, now, CoinEnd::Owner).await
    }

    /// Cancels an open round whose live observation ended, and settles a
    /// round that is due. Returns the round if this step ended it.
    ///
    /// `live` is read after the mutex and the connection are held, so a
    /// drop seen while waiting cancels instead of paying. What remains is
    /// a drop during the settlement transaction itself (accepted by the
    /// owner, 2026-12-18).
    pub async fn step(
        &self,
        pool: &SqlitePool,
        live: &(dyn Fn() -> LiveWindow + Sync),
        now: Millis,
    ) -> Result<Option<CoinView>> {
        let bound = self.bound.lock().await;
        let mut c = pool.acquire().await.map_err(storage)?;
        let live = live();
        let Some(round) = suit_games::coin_info(&mut c)
            .await?
            .filter(|r| r.state == CoinState::Open)
        else {
            return Ok(None);
        };
        let opened_in = bound
            .as_ref()
            .filter(|(id, _)| *id == round.id)
            .map(|(_, generation)| *generation);
        if opened_in.is_none() || live.generation() != opened_in {
            let view = suit_games::cancel_coin(&mut c, &round.id, now, CoinEnd::Offline).await?;
            return Ok(Some(view));
        }
        suit_games::tick_coin(&mut c, now).await
    }
}

/// The host loop: steps the round and publishes the overlay `coin` view on
/// every change, and every step while a round is open (for the countdown).
pub async fn run(app: tauri::AppHandle) {
    use tauri::Manager;
    let mut last: Option<serde_json::Value> = None;
    loop {
        tokio::time::sleep(STEP).await;
        let state = app.state::<crate::state::AppState>();
        let Some(db) = state.database() else { continue };
        let live = || state.twitch.live_now();
        if let Err(e) = state
            .coin
            .step(&db.pool, &live, suit_core::now_millis())
            .await
        {
            tracing::warn!(code = ?e.code, "coin step failed; retrying");
        }
        let Ok(status) = state
            .coin
            .status(&db.pool, &live, suit_core::now_millis())
            .await
        else {
            continue;
        };
        let open = status
            .round
            .as_ref()
            .is_some_and(|r| r.state == CoinState::Open);
        let payload = serde_json::to_value(&status.round).unwrap_or_default();
        crate::diag::PHASES.observe("coin", &payload);
        if open || last.as_ref() != Some(&payload) {
            state
                .overlay
                .hub
                .publish_snapshot(suit_overlay::View::Coin, payload.clone());
            last = Some(payload);
        }
    }
}

#[cfg(test)]
mod tests {
    use suit_core::DataEnvironment;
    use suit_db::{OpenOptions, open_database};

    use super::*;

    const T0: Millis = 1_765_700_000_000;

    async fn pool() -> (tempfile::TempDir, SqlitePool, i64) {
        let dir = tempfile::tempdir().unwrap();
        let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
        o.now = Some(T0);
        let db = open_database(o).await.unwrap();
        let mut c = db.pool.acquire().await.unwrap();
        suit_economy::ensure_rules(&mut c, T0 - 60_000)
            .await
            .unwrap();
        let user = sqlx::query(
            "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
             VALUES ('7', 'pilot7', 'Pilot7', 1, ?, ?)",
        )
        .bind(T0)
        .bind(T0)
        .execute(&mut *c)
        .await
        .unwrap()
        .last_insert_rowid();
        (dir, db.pool.clone(), user)
    }

    fn live(generation: u64) -> LiveWindow {
        LiveWindow::Open {
            generation,
            since: T0 - 60_000,
        }
    }

    async fn vote(pool: &SqlitePool, user: i64, at: Millis) {
        let mut c = pool.acquire().await.unwrap();
        suit_games::vote_coin(&mut c, user, suit_games::CoinSide::Heads, at)
            .await
            .unwrap();
    }

    async fn qc(pool: &SqlitePool, user: i64) -> i64 {
        let mut c = pool.acquire().await.unwrap();
        suit_economy::balances(&mut c, user).await.unwrap().qc
    }

    #[tokio::test]
    async fn a_round_opens_only_while_live_and_settles_in_the_same_observation() {
        let (_d, pool, user) = pool().await;
        let host = CoinHost::default();
        let e = host
            .open(&pool, &|| LiveWindow::Closed, RewardKind::Qc, 100, 10, T0)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidStateTransition);
        assert_eq!(e.details.unwrap()["reason"], "offline");
        host.open(&pool, &|| live(3), RewardKind::Qc, 100, 10, T0)
            .await
            .unwrap();
        vote(&pool, user, T0 + 1).await;
        assert_eq!(
            host.step(&pool, &|| live(3), T0 + 9_999).await.unwrap(),
            None
        );
        let done = host
            .step(&pool, &|| live(3), T0 + 10_000)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((done.state, done.awarded), (CoinState::Settled, 1));
        assert_eq!(qc(&pool, user).await, 100);
        assert_eq!(
            host.step(&pool, &|| live(3), T0 + 11_000).await.unwrap(),
            None
        );
        let status = host.status(&pool, &|| live(3), T0 + 12_000).await.unwrap();
        assert_eq!(status.round.unwrap().state, CoinState::Settled);
        assert!(status.live);
    }

    #[tokio::test]
    async fn a_stream_drop_or_a_new_observation_cancels_without_paying() {
        // Offline, or live again in a new observation; before or after the
        // close time: always cancelled, nobody paid.
        for after in [LiveWindow::Closed, live(4)] {
            for at in [T0 + 5_000, T0 + 20_000] {
                let (_d, pool, user) = pool().await;
                let host = CoinHost::default();
                host.open(&pool, &|| live(3), RewardKind::Qc, 100, 10, T0)
                    .await
                    .unwrap();
                vote(&pool, user, T0 + 1).await;
                let done = host.step(&pool, &|| after, at).await.unwrap().unwrap();
                assert_eq!(
                    (done.state, done.end_reason, done.awarded),
                    (CoinState::Cancelled, Some(CoinEnd::Offline), 0),
                    "{after:?} at {at}"
                );
                assert_eq!(qc(&pool, user).await, 0);
            }
        }
    }

    #[tokio::test]
    async fn a_round_found_open_at_start_is_cancelled() {
        // The app restarts, live or offline: a new host, same database.
        for now_live in [live(3), LiveWindow::Closed] {
            let (_d, pool, user) = pool().await;
            CoinHost::default()
                .open(&pool, &|| live(3), RewardKind::Qc, 100, 10, T0)
                .await
                .unwrap();
            vote(&pool, user, T0 + 1).await;
            let host = CoinHost::default();
            let done = host
                .step(&pool, &|| now_live, T0 + 20_000)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(done.end_reason, Some(CoinEnd::Offline), "{now_live:?}");
            assert_eq!(qc(&pool, user).await, 0);
        }
    }

    #[tokio::test]
    async fn a_round_this_host_did_not_open_is_cancelled() {
        let (_d, pool, user) = pool().await;
        let host = CoinHost::default();
        let first = host
            .open(&pool, &|| live(3), RewardKind::Qc, 100, 10, T0)
            .await
            .unwrap();
        host.cancel(&pool, &first.id, T0 + 1).await.unwrap();
        // Another round appears without going through this host.
        let mut c = pool.acquire().await.unwrap();
        suit_games::open_coin(&mut c, RewardKind::Qc, 100, 10, T0 + 2)
            .await
            .unwrap();
        drop(c);
        vote(&pool, user, T0 + 3).await;
        let done = host
            .step(&pool, &|| live(3), T0 + 20_000)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(done.end_reason, Some(CoinEnd::Offline));
        assert_eq!(qc(&pool, user).await, 0);
    }

    #[tokio::test]
    async fn the_streamer_cancels_only_the_round_named() {
        let (_d, pool, _user) = pool().await;
        let host = CoinHost::default();
        let first = host
            .open(&pool, &|| live(3), RewardKind::Qc, 100, 10, T0)
            .await
            .unwrap();
        host.cancel(&pool, &first.id, T0 + 1).await.unwrap();
        let second = host
            .open(&pool, &|| live(3), RewardKind::Qc, 100, 10, T0 + 2)
            .await
            .unwrap();
        assert!(
            host.cancel(&pool, &first.id, T0 + 3).await.is_err(),
            "stale id"
        );
        let status = host.status(&pool, &|| live(3), T0 + 4).await.unwrap();
        assert_eq!(status.round.unwrap().id, second.id);
        let done = host.cancel(&pool, &second.id, T0 + 5).await.unwrap();
        assert_eq!(done.end_reason, Some(CoinEnd::Owner));
    }

    #[tokio::test]
    async fn a_drop_seen_while_waiting_for_the_mutex_cancels_instead_of_paying() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let (_d, pool, user) = pool().await;
        let host = std::sync::Arc::new(CoinHost::default());
        host.open(&pool, &|| live(3), RewardKind::Qc, 100, 10, T0)
            .await
            .unwrap();
        vote(&pool, user, T0 + 1).await;
        let online = std::sync::Arc::new(AtomicBool::new(true));
        // Something else holds the host (an IPC call) while the stream drops.
        let held = host.bound.lock().await;
        let task = {
            let (host, pool, online) = (host.clone(), pool.clone(), online.clone());
            tokio::spawn(async move {
                let source = move || {
                    if online.load(Ordering::SeqCst) {
                        live(3)
                    } else {
                        LiveWindow::Closed
                    }
                };
                host.step(&pool, &source, T0 + 10_000).await
            })
        };
        tokio::time::sleep(Duration::from_millis(50)).await;
        online.store(false, Ordering::SeqCst);
        drop(held);
        let done = task.await.unwrap().unwrap().unwrap();
        assert_eq!(
            (done.state, done.end_reason),
            (CoinState::Cancelled, Some(CoinEnd::Offline))
        );
        assert_eq!(qc(&pool, user).await, 0);
    }

    /// The IPC shape `coin_get_state` sends, pinned in a fixture that the
    /// renderer's `coin.ts` test reads too.
    #[test]
    fn the_ipc_json_matches_the_shared_fixture() {
        let status = CoinStatus {
            round: Some(CoinView {
                id: "00000000-0000-4000-8000-000000000001".into(),
                state: CoinState::Cancelled,
                kind: RewardKind::Tickets,
                amount: 5,
                opens_at: 1_765_700_000_000,
                closes_at: 1_765_700_010_000,
                heads: 3,
                tails: 2,
                winner: Some(suit_games::CoinSide::Heads),
                awarded: 0,
                ended_at: Some(1_765_700_012_000),
                end_reason: Some(CoinEnd::Offline),
            }),
            live: true,
            server_now: 1_765_700_013_000,
        };
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/suit-coin-ipc.json"
        ))
        .unwrap();
        assert_eq!(serde_json::to_value(&status).unwrap(), fixture);
    }
}
