//! Live Quiz against the real profile schema. Only synthetic questions.
use serde_json::{Value, json};
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    Applied, Op, balances, credit_qc, credit_tickets, ensure_rules, refund_tickets, set_quarantine,
};
use suit_games::{RewardKind, quiz::*};
const BANK: &str = include_str!("../../../tests/fixtures/suit-quiz-bank.json");
const IPC: &str = include_str!("../../../tests/fixtures/suit-quiz-ipc.json");
fn config() -> Config {
    serde_json::from_value(serde_json::from_str::<Value>(IPC).unwrap()["quiz"]["config"].clone())
        .unwrap()
}
const T0: i64 = 1_765_700_000_000;

const LIVE: Observation = Observation {
    generation: 8,
    since: T0 - 60000,
};

async fn pool() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    ensure_rules(&mut c, T0).await.unwrap();
    (dir, db.pool)
}

/// A follower holding `qc`.
async fn pilot(c: &mut SqliteConnection, n: i64, qc: i64) -> i64 {
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(format!("{}", 2000 + n))
    .bind(format!("pilot{n}"))
    .bind(format!("Pilot{n}"))
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid();
    if qc > 0 {
        let ev = format!("seed-{n}");
        let op = Op {
            event_id: &ev,
            actor: "test",
            source: "presence",
            reason: None,
            at: T0,
        };
        credit_qc(c, id, qc, op).await.unwrap();
    }
    id
}

async fn qc(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().qc
}

async fn lobby(c: &mut SqliteConnection, cfg: Config) -> (String, Vec<i64>) {
    let id = open(c, cfg, BANK, LIVE, T0).await.unwrap().id;
    let mut users = vec![];
    for i in 1..=3 {
        let user = pilot(c, i, 100).await;
        sqlx::query("INSERT INTO subscription_status(user_id,tier,updated_at) VALUES (?,?,?)")
            .bind(user)
            .bind(format!("tier{i}"))
            .bind(T0)
            .execute(&mut *c)
            .await
            .unwrap();
        credit_tickets(
            c,
            user,
            10,
            Op {
                event_id: &format!("tickets-{i}"),
                actor: "test",
                source: "community_event",
                reason: None,
                at: T0,
            },
        )
        .await
        .unwrap();
        assert_eq!(
            join(c, user, &format!("Pilot{i}"), LIVE, T0 + 10)
                .await
                .unwrap(),
            Join::Joined
        );
        assert_eq!(
            join(c, user, "duplicate", LIVE, T0 + 11).await.unwrap(),
            Join::Ignored
        );
        users.push(user);
    }
    (id, users)
}

async fn tick(c: &mut SqliteConnection, id: &str, offset: i64) -> Value {
    json!(step(c, Some(id), T0 + offset).await.unwrap().unwrap())
}
fn key(v: &Value) -> char {
    let n = &v["question"].as_str().unwrap()[8..9];
    v["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["label"] == n)
        .unwrap()["key"]
        .as_str()
        .unwrap()
        .chars()
        .next()
        .unwrap()
}

#[tokio::test]
async fn fixture_invalid_bank_ack_and_exclusive_open() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut cfg = config();
    cfg.shields = true;
    assert!(open(&mut c, cfg, BANK, LIVE, T0).await.is_err());
    assert!(
        open(
            &mut c,
            config(),
            &BANK.replace("TEST-2", "TEST-1"),
            LIVE,
            T0
        )
        .await
        .is_err()
    );
    let mut v = open(&mut c, config(), BANK, LIVE, T0).await.unwrap();
    v.id = "fixture".into();
    assert_eq!(
        json!({"live":true,"quiz":v}),
        serde_json::from_str::<Value>(IPC).unwrap()
    );
    assert!(
        matches!(suit_games::open_coin(&mut c,RewardKind::Qc,10,20,T0).await,Err(e) if e.code==ErrorCode::GameActive)
    );
    assert!(open(&mut c, config(), BANK, LIVE, T0).await.is_err());
}

#[tokio::test]
async fn secrecy_cutoffs_automatic_reveal_elimination_and_exactly_once_payout() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config()).await;
    let v = tick(&mut c, &id, 15000).await;
    assert_eq!(v["phase"], "running");
    for secret in ["correct", "explanation", "votes", "user", "TEST-"] {
        assert!(!v.to_string().contains(secret));
    }
    let k = key(&v);
    assert_eq!(
        answer(&mut c, u[0], k, T0 + 14999, T0 + 15010, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Ignored
    );
    assert_eq!(
        answer(&mut c, u[0], k, T0 + 15100, T0 + 15101, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Applied
    );
    assert_eq!(
        answer(&mut c, u[0], 'B', T0 + 15200, T0 + 15201, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Ignored
    );
    let delay = tick(&mut c, &id, 35000).await;
    assert_eq!(delay["phase"], "safety_delay");
    assert!(delay.get("correctOptionKey").is_none());
    assert_eq!(
        answer(&mut c, u[1], k, T0 + 35000, T0 + 35001, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Ignored
    );
    assert_eq!(
        answer(&mut c, u[1], k, T0 + 34999, T0 + 37000, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Ignored
    );
    assert_eq!(
        answer(&mut c, u[1], k, T0 + 34999, T0 + 35001, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Applied
    );
    let reveal = tick(&mut c, &id, 37000).await;
    assert_eq!(reveal["correctOptionKey"], json!(k));
    assert_eq!(reveal["survivorCount"], 2);
    let next = tick(&mut c, &id, 42000).await;
    assert_eq!(next["round"], 2);
    assert_ne!(key(&next), k);
    assert!(next.get("correctOptionKey").is_none());
    assert_eq!(
        answer(&mut c, u[2], key(&next), T0 + 42100, T0 + 42150, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Ignored
    );
    // Everybody misses, so the two survivors stay.
    assert_eq!(tick(&mut c, &id, 64000).await["survivorCount"], 2);
    assert_eq!(tick(&mut c, &id, 69000).await["phase"], "finished");
    tick(&mut c, &id, 70000).await;
    assert!(cancel(&mut c, &id, End::Owner, T0 + 71000).await.is_err());
    for (user, n) in u.iter().zip([16, 14, 12]) {
        let w = balances(&mut c, *user).await.unwrap();
        assert_eq!((w.qc, w.tickets), (90, n));
    }
}

#[tokio::test]
async fn restart_or_drop_refunds_both_currencies_even_after_quarantine() {
    for kind in [RewardKind::Qc, RewardKind::Tickets] {
        let (_d, pool) = pool().await;
        let mut c = pool.acquire().await.unwrap();
        let mut cfg = config();
        cfg.fee_kind = kind;
        cfg.fee = 2;
        let (id, u) = lobby(&mut c, cfg).await;
        tick(&mut c, &id, 15000).await;
        set_quarantine(&mut c, u[0], true, "q", "test", "test", T0 + 15500)
            .await
            .unwrap();
        assert_eq!(
            step(&mut c, None, T0 + 16000).await.unwrap().unwrap().end,
            Some(End::Offline)
        );
        assert_eq!(tick(&mut c, &id, 90000).await["phase"], "cancelled");
        if kind == RewardKind::Tickets {
            let event = format!("quiz:{id}:fee:{}", u[0]);
            assert_eq!(
                refund_tickets(&mut c, u[0], &event, T0 + 20000)
                    .await
                    .unwrap(),
                Applied::Duplicate
            );
            assert!(
                refund_tickets(&mut c, u[1], &event, T0 + 20000)
                    .await
                    .is_err()
            );
        }
        for user in u {
            let w = balances(&mut c, user).await.unwrap();
            assert_eq!((w.qc, w.tickets), (100, 10));
        }
    }
}

#[tokio::test]
async fn shield_tiers_and_paused_payout_return_ticket_fees() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut cfg = config();
    cfg.fee_kind = RewardKind::Tickets;
    cfg.fee = 1;
    cfg.prize_kind = RewardKind::Qc;
    cfg.shields = true;
    cfg.acknowledge_advantage = true;
    cfg.rounds = 1;
    let (id, u) = lobby(&mut c, cfg).await;
    let v = tick(&mut c, &id, 15000).await;
    assert_eq!(
        answer(&mut c, u[2], key(&v), T0 + 15001, T0 + 15001, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Applied
    );
    let v = tick(&mut c, &id, 37000).await;
    assert_eq!(v["shields"], json!({"tier1":0,"tier2":1,"tier3":1}));
    assert_eq!(v["survivorCount"], 3);
    sqlx::query(r#"INSERT OR REPLACE INTO application_settings (key,value_json,updated_at) VALUES ('earning_controls','{"qp":false,"tickets":true}',?)"#).bind(T0+38000).execute(&mut *c).await.unwrap();
    assert_eq!(tick(&mut c, &id, 42000).await["end"], "paused");
    assert_eq!(qc(&mut c, u[2]).await, 100);
    assert_eq!(balances(&mut c, u[2]).await.unwrap().tickets, 10);
}

#[tokio::test]
async fn generation_change_during_settlement_rolls_back_the_whole_podium() {
    use std::sync::atomic::{AtomicU64, Ordering};
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut cfg = config();
    cfg.rounds = 1;
    let (id, users) = lobby(&mut c, cfg).await;
    tick(&mut c, &id, 15000).await;
    tick(&mut c, &id, 37000).await;
    drop(c);
    // Generation 8 under the lock, generation 9 immediately before commit.
    let gate = AtomicU64::new(8);
    let result = guarded_step(
        &pool,
        Some((&id, 8)),
        || Some(gate.fetch_add(1, Ordering::SeqCst)),
        || T0 + 42000,
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(result.end, Some(End::Offline));
    let mut c = pool.acquire().await.unwrap();
    for u in users {
        let w = balances(&mut c, u).await.unwrap();
        assert_eq!((w.qc, w.tickets), (100, 10));
    }
    let paid: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM ticket_wallet_transactions WHERE event_id LIKE 'quiz:%:place:%'",
    )
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(paid, 0);
}

#[tokio::test]
async fn owner_cancel_is_id_bound_and_too_few_players_get_the_entry_back() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let id = open(&mut c, config(), BANK, LIVE, T0).await.unwrap().id;
    let user = pilot(&mut c, 1, 100).await;
    join(&mut c, user, "Pilot", LIVE, T0 + 1).await.unwrap();
    assert_eq!(tick(&mut c, &id, 15000).await["end"], "tooFew");
    assert_eq!(qc(&mut c, user).await, 100);
    let new_id = open(&mut c, config(), BANK, LIVE, T0 + 20000)
        .await
        .unwrap()
        .id;
    join(&mut c, user, "Pilot", LIVE, T0 + 20001).await.unwrap();
    assert!(cancel(&mut c, &id, End::Owner, T0 + 21000).await.is_err());
    assert_eq!(qc(&mut c, user).await, 90);
    cancel(&mut c, &new_id, End::Owner, T0 + 22000)
        .await
        .unwrap();
    assert_eq!(qc(&mut c, user).await, 100);
}
