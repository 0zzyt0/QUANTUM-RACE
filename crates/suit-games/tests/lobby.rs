//! SQP-047a: the shared entry-fee ledger ids and the one-game-at-a-time rule.

use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{Op, balances, credit_qc, ensure_rules};
use suit_games::RewardKind;
use suit_games::entry::{Charge, charge_fee, fee_event, refund_event, refund_fee};
use suit_games::lobby::{Game, active_games, ensure_can_open, open_lobby};
use suit_games::race::proto::{PrizeKind, TrackSize};
use suit_games::race::round::{RaceConfig, RaceEnd, cancel_race, open_race};

const T0: i64 = 1_765_700_000_000;

async fn pool() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    ensure_rules(&mut c, T0).await.unwrap();
    (dir, db.pool)
}

async fn player(c: &mut SqliteConnection, qc: i64) -> i64 {
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES ('3001', 'miner', 'Miner', 1, ?, ?)",
    )
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid();
    let op = Op {
        event_id: "seed",
        actor: "test",
        source: "presence",
        reason: None,
        at: T0,
    };
    credit_qc(c, id, qc, op).await.unwrap();
    id
}

async fn qc(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().qc
}

/// Ledger rows of `event` (one per QC bucket, as `<event>:g` / `<event>:l`).
async fn rows(c: &mut SqliteConnection, event: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM quantum_transactions WHERE event_id IN (? || ':g', ? || ':l')",
    )
    .bind(event)
    .bind(event)
    .fetch_one(&mut *c)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_fee_is_charged_once_and_refunded_once() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let u = player(&mut c, 100).await;

    assert_eq!(fee_event("mining", "g1", u), format!("mining:g1:fee:{u}"));
    assert_eq!(
        refund_event("mining", "g1", u),
        format!("mining:g1:refund:{u}")
    );
    assert_eq!(
        charge_fee(&mut c, "mining", "g1", u, 0, T0).await.unwrap(),
        Charge::Free
    );
    assert_eq!(
        charge_fee(&mut c, "mining", "g1", u, 101, T0)
            .await
            .unwrap(),
        Charge::NotEnoughQc
    );
    assert_eq!(qc(&mut c, u).await, 100);

    let charged = Charge::Charged(fee_event("mining", "g1", u));
    assert_eq!(
        charge_fee(&mut c, "mining", "g1", u, 60, T0).await.unwrap(),
        charged
    );
    // A replayed join is the same ledger row: still one charge.
    assert_eq!(
        charge_fee(&mut c, "mining", "g1", u, 60, T0).await.unwrap(),
        charged
    );
    assert_eq!(qc(&mut c, u).await, 40);
    let legs = rows(&mut c, &fee_event("mining", "g1", u)).await;
    assert!(legs > 0);

    let charge = fee_event("mining", "g1", u);
    refund_fee(&mut c, "mining", "g1", u, &charge, T0 + 5)
        .await
        .unwrap();
    refund_fee(&mut c, "mining", "g1", u, &charge, T0 + 9)
        .await
        .unwrap();
    assert_eq!(qc(&mut c, u).await, 100);
    assert_eq!(rows(&mut c, &refund_event("mining", "g1", u)).await, legs);
    // Another game's id, or another player, can never refund this charge.
    for (game, id, user) in [
        ("datahack", "g9", u),
        ("mining", "g2", u),
        ("mining", "g1", u + 1),
    ] {
        let e = refund_fee(&mut c, game, id, user, &charge, T0 + 9)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument);
    }
    assert_eq!(qc(&mut c, u).await, 100);
}

#[tokio::test]
async fn one_game_takes_entries_at_a_time() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    assert!(active_games(&mut c).await.unwrap().is_empty());
    assert_eq!(open_lobby(&mut c).await.unwrap(), None);

    let race = RaceConfig {
        system: "stanton".into(),
        variant: 0,
        size: TrackSize::Medium,
        prize_kind: PrizeKind::Qc,
        prize_amount: 100,
        caja_label: None,
        entry_fee_qc: 0,
        lobby_seconds: 60,
        laps: 1,
        music_track: "auto".into(),
    };
    let r = open_race(&mut c, race, T0).await.unwrap();
    assert_eq!(active_games(&mut c).await.unwrap(), [Game::Race]);
    assert_eq!(open_lobby(&mut c).await.unwrap(), Some(Game::Race));
    let busy = |e: suit_core::Error| e.code == ErrorCode::GameActive;
    assert!(busy(ensure_can_open(&mut c, Game::Race).await.unwrap_err()));
    assert!(busy(ensure_can_open(&mut c, Game::Quiz).await.unwrap_err()));
    // Cara o Cruz takes no entries and may run beside a race, as before.
    ensure_can_open(&mut c, Game::Coin).await.unwrap();
    suit_games::open_coin(&mut c, RewardKind::Qc, 10, 20, T0)
        .await
        .unwrap();
    assert_eq!(
        active_games(&mut c).await.unwrap(),
        [Game::Coin, Game::Race]
    );

    cancel_race(&mut c, &r.id, T0 + 1, RaceEnd::Owner)
        .await
        .unwrap();
    assert_eq!(open_lobby(&mut c).await.unwrap(), None);
    assert!(busy(ensure_can_open(&mut c, Game::Quiz).await.unwrap_err()));
    ensure_can_open(&mut c, Game::Race).await.unwrap();
}
