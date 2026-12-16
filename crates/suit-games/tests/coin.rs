//! SQP-025: Cara o Cruz (ADR-0023 §9), v1 parity plus the owner's rules.

use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{Verdict, balances, ensure_rules, set_quarantine};
use suit_games::coin::{CoinState, KEY};
use suit_games::{
    CoinEnd, CoinSide, RewardKind, VoteOutcome, cancel_coin, coin_info, open_coin, settle_coin,
    tick_coin, vote_coin,
};

const T0: i64 = 1_765_700_000_000;
use CoinSide::{Heads, Tails};

async fn pool(environment: DataEnvironment) -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), environment);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    ensure_rules(&mut c, T0).await.unwrap();
    (dir, db.pool)
}

async fn viewer(c: &mut SqliteConnection, n: i64, follower: bool) -> i64 {
    sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(format!("{}", 1000 + n))
    .bind(format!("pilot{n}"))
    .bind(format!("Pilot{n}"))
    .bind(follower)
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid()
}

async fn viewers(c: &mut SqliteConnection, n: i64) -> Vec<i64> {
    let mut out = Vec::new();
    for i in 0..n {
        out.push(viewer(c, i, true).await);
    }
    out
}

async fn qc(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().qc
}

async fn tickets(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().tickets
}

#[tokio::test]
async fn every_majority_voter_gets_the_full_reward_once() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 5).await;
    let round = open_coin(&mut c, RewardKind::Qc, 100, 10, T0)
        .await
        .unwrap();
    for (u, side) in v.iter().zip([Heads, Heads, Heads, Tails, Tails]) {
        assert_eq!(
            vote_coin(&mut c, *u, side, T0 + 1).await.unwrap(),
            VoteOutcome::Counted
        );
    }
    assert!(
        settle_coin(&mut c, &round.id, T0 + 9_999).await.is_err(),
        "voting still open"
    );
    // The host ticks a little late: credits still carry the closing time.
    let done = tick_coin(&mut c, T0 + 12_000).await.unwrap().unwrap();
    assert_eq!(
        (
            done.state,
            done.winner,
            done.awarded,
            done.heads,
            done.tails
        ),
        (CoinState::Settled, Some(Heads), 3, 3, 2)
    );
    let again = settle_coin(&mut c, &round.id, T0 + 10_001).await.unwrap();
    assert_eq!(again, done, "settling twice changes nothing");
    assert_eq!(tick_coin(&mut c, T0 + 20_000).await.unwrap(), None);
    let mut got = Vec::new();
    for u in &v {
        got.push(qc(&mut c, *u).await);
    }
    assert_eq!(
        got,
        [100, 100, 100, 0, 0],
        "full reward each, never a share"
    );
    let (source, at): (String, i64) =
        sqlx::query_as("SELECT source, created_at FROM quantum_transactions WHERE event_id = ?")
            .bind(format!("coin:{}:{}", round.id, v[0]))
            .fetch_one(&mut *c)
            .await
            .unwrap();
    assert_eq!((source.as_str(), at), ("community_event", T0 + 10_000));
    let actions: Vec<String> =
        sqlx::query_scalar("SELECT action FROM audit_logs WHERE target_type = 'coin' ORDER BY id")
            .fetch_all(&mut *c)
            .await
            .unwrap();
    assert_eq!(actions, ["coin.opened", "coin.settled"]);
}

#[tokio::test]
async fn ticket_rewards_go_to_the_wallet() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 3).await;
    open_coin(&mut c, RewardKind::Tickets, 2, 10, T0)
        .await
        .unwrap();
    for (u, side) in v.iter().zip([Heads, Tails, Tails]) {
        vote_coin(&mut c, *u, side, T0 + 1).await.unwrap();
    }
    let done = tick_coin(&mut c, T0 + 10_000).await.unwrap().unwrap();
    assert_eq!((done.winner, done.awarded), (Some(Tails), 2));
    let mut got = Vec::new();
    for u in &v {
        got.push(tickets(&mut c, *u).await);
    }
    assert_eq!(got, [0, 2, 2]);
}

#[tokio::test]
async fn a_tie_or_an_empty_round_pays_nobody() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 2).await;
    open_coin(&mut c, RewardKind::Qc, 100, 10, T0)
        .await
        .unwrap();
    vote_coin(&mut c, v[0], Heads, T0 + 1).await.unwrap();
    vote_coin(&mut c, v[1], Tails, T0 + 1).await.unwrap();
    let tie = tick_coin(&mut c, T0 + 10_000).await.unwrap().unwrap();
    assert_eq!(
        (tie.state, tie.winner, tie.awarded),
        (CoinState::Settled, None, 0)
    );
    open_coin(&mut c, RewardKind::Qc, 100, 10, T0 + 20_000)
        .await
        .unwrap();
    let empty = tick_coin(&mut c, T0 + 30_000).await.unwrap().unwrap();
    assert_eq!((empty.winner, empty.awarded), (None, 0));
    assert_eq!(qc(&mut c, v[0]).await + qc(&mut c, v[1]).await, 0);
}

#[tokio::test]
async fn the_first_vote_counts_inside_the_window_only() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 2).await;
    assert_eq!(
        vote_coin(&mut c, v[0], Heads, T0).await.unwrap(),
        VoteOutcome::NoRound
    );
    open_coin(&mut c, RewardKind::Qc, 50, 10, T0 + 100)
        .await
        .unwrap();
    assert_eq!(
        vote_coin(&mut c, v[0], Heads, T0 + 99).await.unwrap(),
        VoteOutcome::Closed,
        "sent before the round opened"
    );
    assert_eq!(
        vote_coin(&mut c, v[0], Tails, T0 + 100).await.unwrap(),
        VoteOutcome::Counted
    );
    assert_eq!(
        vote_coin(&mut c, v[0], Heads, T0 + 200).await.unwrap(),
        VoteOutcome::AlreadyVoted,
        "changing sides is ignored"
    );
    assert_eq!(
        vote_coin(&mut c, v[1], Heads, T0 + 10_100).await.unwrap(),
        VoteOutcome::Closed,
        "sent after voting closed"
    );
    let info = coin_info(&mut c).await.unwrap().unwrap();
    assert_eq!((info.heads, info.tails), (0, 1));
    assert!(vote_coin(&mut c, 0, Heads, T0 + 200).await.is_err());
}

#[tokio::test]
async fn only_followers_outside_quarantine_can_vote() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let guest = viewer(&mut c, 1, false).await;
    let held = viewer(&mut c, 2, true).await;
    set_quarantine(&mut c, held, true, "q-1", "spam bot", "owner", T0)
        .await
        .unwrap();
    open_coin(&mut c, RewardKind::Qc, 50, 10, T0 + 1)
        .await
        .unwrap();
    assert_eq!(
        vote_coin(&mut c, guest, Heads, T0 + 2).await.unwrap(),
        VoteOutcome::NotEligible(Verdict::NotFollower)
    );
    assert_eq!(
        vote_coin(&mut c, held, Heads, T0 + 2).await.unwrap(),
        VoteOutcome::NotEligible(Verdict::Quarantined)
    );
    let info = coin_info(&mut c).await.unwrap().unwrap();
    assert_eq!(info.heads + info.tails, 0, "nothing stored");
}

#[tokio::test]
async fn a_winner_who_can_no_longer_earn_is_skipped() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 3).await;
    open_coin(&mut c, RewardKind::Qc, 100, 10, T0)
        .await
        .unwrap();
    for u in &v {
        vote_coin(&mut c, *u, Heads, T0 + 1).await.unwrap();
    }
    set_quarantine(&mut c, v[1], true, "q-2", "spam bot", "owner", T0 + 2)
        .await
        .unwrap();
    sqlx::query("UPDATE users SET is_follower = 0 WHERE id = ?")
        .bind(v[2])
        .execute(&mut *c)
        .await
        .unwrap();
    let done = tick_coin(&mut c, T0 + 10_000).await.unwrap().unwrap();
    assert_eq!(done.awarded, 1);
    assert_eq!(
        (
            qc(&mut c, v[0]).await,
            qc(&mut c, v[1]).await,
            qc(&mut c, v[2]).await
        ),
        (100, 0, 0)
    );
}

#[tokio::test]
async fn a_paused_earning_cancels_without_paying() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 1).await;
    open_coin(&mut c, RewardKind::Qc, 100, 10, T0)
        .await
        .unwrap();
    vote_coin(&mut c, v[0], Heads, T0 + 1).await.unwrap();
    // The streamer pauses QC earning before voting closes (v1 history).
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) \
         VALUES ('earning_controls', '{\"qp\":false,\"tickets\":true}', ?)",
    )
    .bind(T0 + 5)
    .execute(&mut *c)
    .await
    .unwrap();
    suit_economy::audit::write_audit(
        &mut c,
        &suit_economy::audit::AuditEntry {
            action: "earning.control_changed",
            actor: "owner",
            target_type: Some("earning"),
            target_id: Some("qp"),
            payload: serde_json::json!({ "before": { "qp": true, "tickets": true }, "after": { "qp": false, "tickets": true } }),
            at: T0 + 5,
        },
    )
    .await
    .unwrap();
    let done = tick_coin(&mut c, T0 + 10_000).await.unwrap().unwrap();
    assert_eq!(
        (done.state, done.end_reason, done.awarded),
        (CoinState::Cancelled, Some(CoinEnd::Paused), 0)
    );
    assert_eq!(qc(&mut c, v[0]).await, 0);
    let err = open_coin(&mut c, RewardKind::Qc, 100, 10, T0 + 20_000)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::EarningPaused);
}

#[tokio::test]
async fn a_failed_payout_pays_nobody_and_cancels_the_round() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 2).await;
    open_coin(&mut c, RewardKind::Qc, 100, 10, T0)
        .await
        .unwrap();
    for u in &v {
        vote_coin(&mut c, *u, Heads, T0 + 1).await.unwrap();
    }
    // The second credit fails: the first must be rolled back too.
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "CREATE TEMP TRIGGER fail_second BEFORE INSERT ON quantum_transactions \
         WHEN NEW.user_id = {} BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: test'); END",
        v[1]
    )))
    .execute(&mut *c)
    .await
    .unwrap();
    let done = tick_coin(&mut c, T0 + 10_000).await.unwrap().unwrap();
    assert_eq!(
        (done.state, done.end_reason, done.awarded),
        (CoinState::Cancelled, Some(CoinEnd::PayoutFailed), 0)
    );
    assert_eq!(qc(&mut c, v[0]).await, 0);
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM quantum_transactions")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn opening_rules() {
    let (_d, demo) = pool(DataEnvironment::Demo).await;
    let mut c = demo.acquire().await.unwrap();
    for (amount, seconds) in [(0, 10), (1_001, 10), (5, 9), (5, 181)] {
        let e = open_coin(&mut c, RewardKind::Qc, amount, seconds, T0)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument, "{amount} {seconds}");
    }
    let round = open_coin(&mut c, RewardKind::Qc, 5, 10, T0).await.unwrap();
    let e = open_coin(&mut c, RewardKind::Qc, 5, 10, T0 + 1)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::GameActive);
    let cancelled = cancel_coin(&mut c, &round.id, T0 + 2, CoinEnd::Owner)
        .await
        .unwrap();
    assert_eq!(cancelled.state, CoinState::Cancelled);
    assert!(
        cancel_coin(&mut c, &round.id, T0 + 3, CoinEnd::Owner)
            .await
            .is_err()
    );
    open_coin(&mut c, RewardKind::Qc, 5, 10, T0 + 4)
        .await
        .unwrap();

    // Production: Ticket rewards need the activated wallet.
    let (_p, prod) = pool(DataEnvironment::Production).await;
    let mut p = prod.acquire().await.unwrap();
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) \
         VALUES ('earning_controls', '{\"qp\":true,\"tickets\":true}', ?)",
    )
    .bind(T0)
    .execute(&mut *p)
    .await
    .unwrap();
    let e = open_coin(&mut p, RewardKind::Tickets, 5, 10, T0)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidStateTransition);
    open_coin(&mut p, RewardKind::Qc, 5, 10, T0).await.unwrap();
}

#[tokio::test]
async fn the_stored_round_never_exposes_voters_in_the_view() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 1).await;
    open_coin(&mut c, RewardKind::Qc, 5, 10, T0).await.unwrap();
    vote_coin(&mut c, v[0], Tails, T0 + 1).await.unwrap();
    let view = serde_json::to_value(coin_info(&mut c).await.unwrap().unwrap()).unwrap();
    assert!(view.get("votes").is_none());
    assert_eq!(view["tails"], 1);
    let stored: String =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = ?")
            .bind(KEY)
            .fetch_one(&mut *c)
            .await
            .unwrap();
    assert!(stored.contains(&format!("\"{}\":\"tails\"", v[0])));
}

#[tokio::test]
async fn a_transient_database_error_keeps_the_round_for_a_retry() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 1).await;
    open_coin(&mut c, RewardKind::Qc, 100, 10, T0)
        .await
        .unwrap();
    vote_coin(&mut c, v[0], Heads, T0 + 1).await.unwrap();
    sqlx::query(
        "CREATE TEMP TRIGGER flaky BEFORE INSERT ON quantum_transactions \
         BEGIN SELECT RAISE(ABORT, 'disk I/O hiccup'); END",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    let e = tick_coin(&mut c, T0 + 10_000).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Internal);
    let info = coin_info(&mut c).await.unwrap().unwrap();
    assert_eq!(info.state, CoinState::Open, "not cancelled");
    sqlx::query("DROP TRIGGER flaky")
        .execute(&mut *c)
        .await
        .unwrap();
    let done = tick_coin(&mut c, T0 + 15_000).await.unwrap().unwrap();
    assert_eq!((done.state, done.awarded), (CoinState::Settled, 1));
    assert_eq!(qc(&mut c, v[0]).await, 100);
}

/// Records a streamer change of the earning switches at `at`, as the host does.
async fn set_controls(c: &mut SqliteConnection, qp: bool, tickets: bool, at: i64) {
    let value = serde_json::json!({ "qp": qp, "tickets": tickets });
    let before: serde_json::Value = sqlx::query_scalar::<_, String>(
        "SELECT value_json FROM application_settings WHERE key = 'earning_controls'",
    )
    .fetch_optional(&mut *c)
    .await
    .unwrap()
    .map_or(serde_json::json!({ "qp": true, "tickets": true }), |v| {
        serde_json::from_str(&v).unwrap()
    });
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) \
         VALUES ('earning_controls', ?, ?) \
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(value.to_string())
    .bind(at)
    .execute(&mut *c)
    .await
    .unwrap();
    for key in ["qp", "tickets"] {
        if before[key] == value[key] {
            continue;
        }
        suit_economy::audit::write_audit(
            c,
            &suit_economy::audit::AuditEntry {
                action: "earning.control_changed",
                actor: "owner",
                target_type: Some("earning"),
                target_id: Some(key),
                payload: serde_json::json!({ "before": before, "after": value }),
                at,
            },
        )
        .await
        .unwrap();
    }
}

#[tokio::test]
async fn a_pause_after_voting_closes_still_cancels_a_late_settlement() {
    for kind in [RewardKind::Qc, RewardKind::Tickets] {
        let (_d, pool) = pool(DataEnvironment::Demo).await;
        let mut c = pool.acquire().await.unwrap();
        let v = viewers(&mut c, 1).await;
        open_coin(&mut c, kind, 100, 10, T0).await.unwrap();
        vote_coin(&mut c, v[0], Heads, T0 + 1).await.unwrap();
        // Voting closed at T0+10s with earning on; the streamer pauses that
        // earning at T0+11s, before the (late) tick at T0+12s.
        let (qp, tk) = match kind {
            RewardKind::Qc => (false, true),
            RewardKind::Tickets => (true, false),
        };
        set_controls(&mut c, qp, tk, T0 + 11_000).await;
        let done = tick_coin(&mut c, T0 + 12_000).await.unwrap().unwrap();
        assert_eq!(
            (done.state, done.end_reason, done.awarded),
            (CoinState::Cancelled, Some(CoinEnd::Paused), 0),
            "{kind:?}"
        );
        assert_eq!(qc(&mut c, v[0]).await + tickets(&mut c, v[0]).await, 0);
    }
}

#[tokio::test]
async fn resuming_before_settlement_does_not_revive_a_paused_close() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let v = viewers(&mut c, 1).await;
    open_coin(&mut c, RewardKind::Qc, 100, 10, T0)
        .await
        .unwrap();
    vote_coin(&mut c, v[0], Heads, T0 + 1).await.unwrap();
    set_controls(&mut c, false, true, T0 + 5_000).await;
    set_controls(&mut c, true, true, T0 + 11_000).await;
    let done = tick_coin(&mut c, T0 + 12_000).await.unwrap().unwrap();
    assert_eq!(done.end_reason, Some(CoinEnd::Paused));
    assert_eq!(qc(&mut c, v[0]).await, 0);
}

#[tokio::test]
async fn every_timestamp_stays_exact() {
    use suit_core::MAX_EXACT;
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    for at in [-1, MAX_EXACT - 9_999, MAX_EXACT, i64::MAX] {
        let e = open_coin(&mut c, RewardKind::Qc, 5, 10, at)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument, "{at}");
    }
    assert_eq!(coin_info(&mut c).await.unwrap(), None, "nothing stored");
    let round = open_coin(&mut c, RewardKind::Qc, 5, 10, T0).await.unwrap();
    for at in [-1, MAX_EXACT + 1, i64::MAX] {
        assert_eq!(
            tick_coin(&mut c, at).await.unwrap_err().code,
            ErrorCode::InvalidArgument
        );
        assert_eq!(
            settle_coin(&mut c, &round.id, at).await.unwrap_err().code,
            ErrorCode::InvalidArgument
        );
        assert_eq!(
            cancel_coin(&mut c, &round.id, at, CoinEnd::Owner)
                .await
                .unwrap_err()
                .code,
            ErrorCode::InvalidArgument
        );
    }
    assert_eq!(
        coin_info(&mut c).await.unwrap().unwrap().state,
        CoinState::Open
    );
    // The latest valid opening closes exactly at the limit.
    cancel_coin(&mut c, &round.id, T0 + 1, CoinEnd::Owner)
        .await
        .unwrap();
    let last = open_coin(&mut c, RewardKind::Qc, 5, 10, MAX_EXACT - 10_000)
        .await
        .unwrap();
    assert_eq!(last.closes_at, MAX_EXACT);
}
