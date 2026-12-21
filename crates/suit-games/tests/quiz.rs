//! Live Quiz against the real profile schema. Only synthetic questions.
use serde_json::{Value, json};
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    Applied, Op, balances, credit_qc, credit_tickets, debit_tickets, ensure_rules, refund_tickets,
    set_quarantine,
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
    for (user, n) in u.iter().zip([16, 10, 10]) {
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
        cfg.fee = if kind == RewardKind::Tickets { 0 } else { 2 };
        let (id, u) = lobby(&mut c, cfg).await;
        if kind == RewardKind::Tickets {
            // Recreate #131's persisted lobby and original ledger charges,
            // without permitting a new lobby to collect tickets.
            for user in &u {
                debit_tickets(
                    &mut c,
                    *user,
                    2,
                    Op {
                        event_id: &format!("quiz:{id}:fee:{user}"),
                        actor: "system",
                        source: "minigame_fee",
                        reason: None,
                        at: T0 + 10,
                    },
                )
                .await
                .unwrap();
            }
            sqlx::query(
                r#"UPDATE application_settings SET value_json =
                json_set(value_json, '$.config.feeKind', 'tickets', '$.config.fee', 2,
                         '$.config.prizes', json('[6,4,2]')) WHERE key='suit_quiz_v1'"#,
            )
            .execute(&mut *c)
            .await
            .unwrap();
        }
        if kind == RewardKind::Qc {
            tick(&mut c, &id, 15000).await;
        }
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
async fn shield_tiers_and_paused_payout_return_qc_fees() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut cfg = config();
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
async fn generation_change_during_settlement_rolls_back_the_prize() {
    use std::sync::atomic::{AtomicU64, Ordering};
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut cfg = config();
    cfg.rounds = 1;
    let (id, users) = lobby(&mut c, cfg).await;
    let v = tick(&mut c, &id, 15000).await;
    respond(&mut c, users[0], key(&v), 15100).await;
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

async fn respond(c: &mut SqliteConnection, user: i64, letter: char, offset: i64) {
    assert_eq!(
        answer(c, user, letter, T0 + offset, T0 + offset + 1, Some(LIVE))
            .await
            .unwrap(),
        AnswerOutcome::Applied
    );
}

#[tokio::test]
async fn reject_legacy_open_requests_before_charging() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut ticket = config();
    ticket.fee = 1;
    ticket.fee_kind = RewardKind::Tickets;
    let mut podium = config();
    podium.prizes = [6, 4, 2];
    let mut expensive = config();
    expensive.prize_kind = RewardKind::Qc;
    expensive.fee = expensive.prizes[0];
    for cfg in [ticket, podium, expensive] {
        assert!(
            matches!(open(&mut c, cfg, BANK, LIVE, T0).await, Err(e) if e.code == ErrorCode::InvalidArgument)
        );
    }
    assert!(info(&mut c, T0).await.unwrap().is_none());
}

#[tokio::test]
async fn collective_misses_never_pay_by_join_order_and_refund_once() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, users) = lobby(&mut c, config()).await;
    for start in [15000, 42000] {
        let v = tick(&mut c, &id, start).await;
        let wrong = if key(&v) == 'A' { 'B' } else { 'A' };
        respond(&mut c, users[1], wrong, start + 1).await;
        assert_eq!(tick(&mut c, &id, start + 22000).await["survivorCount"], 3);
    }
    for t in [69000, 70000] {
        let v = tick(&mut c, &id, t).await;
        assert_eq!(v["end"], "noCorrectAnswers");
        assert_eq!(v["phase"], "cancelled");
        assert!(v.get("winner").is_none());
        assert_eq!(v["leaderboard"], json!([]));
    }
    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT payload_json FROM audit_logs WHERE target_id=? AND action='quiz.cancelled'",
    )
    .bind(&id)
    .fetch_all(&mut *c)
    .await
    .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(
        serde_json::from_str::<Value>(&rows[0]).unwrap()["deferredPrize"],
        json!({"amount":6, "kind":"tickets"})
    );
    for u in users {
        let w = balances(&mut c, u).await.unwrap();
        assert_eq!((w.qc, w.tickets), (100, 10));
    }
}

#[tokio::test]
async fn only_survivor_ineligible_refunds_even_eliminated_players() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, users) = lobby(&mut c, config()).await;
    let v = tick(&mut c, &id, 15000).await;
    respond(&mut c, users[1], key(&v), 15100).await;
    assert_eq!(tick(&mut c, &id, 37000).await["survivorCount"], 1);
    set_quarantine(&mut c, users[1], true, "q", "test", "test", T0 + 39000)
        .await
        .unwrap();
    assert_eq!(tick(&mut c, &id, 42000).await["end"], "noEligibleSurvivor");
    set_quarantine(
        &mut c,
        users[1],
        false,
        "release",
        "test",
        "test",
        T0 + 43000,
    )
    .await
    .unwrap();
    assert_eq!(tick(&mut c, &id, 44000).await["end"], "noEligibleSurvivor");
    for u in users {
        let w = balances(&mut c, u).await.unwrap();
        assert_eq!((w.qc, w.tickets), (100, 10));
    }
}

#[tokio::test]
async fn full_qc_prize_passes_to_next_survivor_on_free_entry() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut cfg = config();
    cfg.fee = 0;
    cfg.prize_kind = RewardKind::Qc;
    cfg.prizes = [1500, 0, 0];
    cfg.rounds = 1;
    let (id, u) = lobby(&mut c, cfg).await;
    let v = tick(&mut c, &id, 15000).await;
    for i in [2, 0, 1] {
        respond(&mut c, u[i], key(&v), if i == 2 { 15001 } else { 15002 }).await;
    }
    let revealed = tick(&mut c, &id, 37000).await;
    assert!(revealed.get("winner").is_none());
    assert_eq!(revealed["leaderboard"][0]["displayName"], "Pilot3");
    sqlx::query("UPDATE users SET is_follower=0 WHERE id=?")
        .bind(u[2])
        .execute(&mut *c)
        .await
        .unwrap();
    for t in [42000, 43000] {
        let v = tick(&mut c, &id, t).await;
        assert_eq!(v["winner"]["displayName"], "Pilot1");
        assert_eq!(v["winner"]["rank"], 2);
        assert_eq!(v["winner"]["paid"], 1500);
        assert_eq!(v["leaderboard"][0]["paid"], 0);
        assert_eq!(v["leaderboard"][2]["paid"], 0);
    }
    for (user, expected) in u.into_iter().zip([1600, 100, 100]) {
        assert_eq!(qc(&mut c, user).await, expected);
    }
}

#[tokio::test]
async fn ticket_winner_can_fall_outside_the_visible_leaderboard() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let mut cfg = config();
    cfg.rounds = 1;
    let (id, mut users) = lobby(&mut c, cfg).await;
    for i in 4..=6 {
        let user = pilot(&mut c, i, 100).await;
        assert_eq!(
            join(&mut c, user, &format!("Pilot{i}"), LIVE, T0 + 100)
                .await
                .unwrap(),
            Join::Joined
        );
        users.push(user);
    }
    let v = tick(&mut c, &id, 15000).await;
    for &u in &users {
        respond(&mut c, u, key(&v), 15100).await;
    }
    tick(&mut c, &id, 37000).await;
    for &u in &users[..5] {
        set_quarantine(
            &mut c,
            u,
            true,
            &format!("q-{u}"),
            "test",
            "test",
            T0 + 38000,
        )
        .await
        .unwrap();
    }
    let paid = tick(&mut c, &id, 42000).await;
    assert_eq!(paid["winner"]["rank"], 6);
    assert_eq!(paid["winner"]["displayName"], "Pilot6");
    assert_eq!(paid["winner"]["paid"], 6);
    assert!(paid["winner"].get("user").is_none());
    assert_eq!(paid["leaderboard"].as_array().unwrap().len(), 5);
    assert_eq!(balances(&mut c, users[5]).await.unwrap().tickets, 6);
    for &u in &users[..5] {
        assert_eq!(qc(&mut c, u).await, 90);
    }
}
