//! SQP-047b: Minería Loca — rounds, picks, the nugget, Quantanium, the
//! consolation, refunds and the one-game-at-a-time rule.

use serde_json::Value;
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{Op, balances, credit_qc, ensure_rules, set_quarantine};
use suit_games::RewardKind;
use suit_games::mining::{self, Config, End, Join, KEY, Phase, Pick, REVEAL_MS, Reward, SAFETY_MS};
use suit_games::quiz::Observation;

const T0: i64 = 1_765_700_000_000;
const OBS: Observation = Observation {
    generation: 7,
    since: T0 - 60_000,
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
async fn miner(c: &mut SqliteConnection, n: i64, qc: i64) -> i64 {
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(format!("{}", 4000 + n))
    .bind(format!("miner{n}"))
    .bind(format!("Miner{n}"))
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
            at: T0 - 1,
        };
        credit_qc(c, id, qc, op).await.unwrap();
    }
    id
}

async fn qc(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().qc
}

async fn tickets(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().tickets
}

fn config() -> Config {
    Config {
        entry_fee_qc: 100,
        prize: Reward {
            kind: RewardKind::Qc,
            amount: 1_000,
        },
        consolation: Reward {
            kind: RewardKind::Qc,
            amount: 150,
        },
        penalty_qc: 50,
        lobby_seconds: 60,
        round_seconds: 45,
    }
}

/// The stored board: the rock of each asteroid (0-based).
async fn board(c: &mut SqliteConnection) -> Vec<String> {
    let raw: String = sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key=?")
        .bind(KEY)
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let v: Value = serde_json::from_str(&raw).unwrap();
    v["board"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r.as_str().unwrap().to_owned())
        .collect()
}

/// The `!N` (1-based) holding `rock` in the current round.
async fn slot_of(c: &mut SqliteConnection, rock: &str) -> u8 {
    let b = board(c).await;
    u8::try_from(b.iter().position(|r| r == rock).unwrap() + 1).unwrap()
}

/// Opens a game and joins `n` miners with 1000 QC each.
async fn lobby(c: &mut SqliteConnection, cfg: Config, n: i64) -> (String, Vec<i64>) {
    let view = mining::open(c, cfg, OBS, T0).await.unwrap();
    let mut users = Vec::new();
    for i in 0..n {
        let u = miner(c, i, 1_000).await;
        let joined = mining::join(c, u, &format!("Miner{i}"), OBS, T0 + 1_000)
            .await
            .unwrap();
        assert_eq!(joined, Join::Joined);
        users.push(u);
    }
    (view.id, users)
}

/// Steps until the phase changes; returns the new view.
async fn advance(c: &mut SqliteConnection, id: &str, at: i64) -> mining::View {
    mining::step(c, Some(id), at).await.unwrap().unwrap()
}

/// From the start of a round (`start`): lets the picks close, passes the
/// safety delay and reveals. Returns the reveal time.
async fn reveal(c: &mut SqliteConnection, id: &str, start: i64) -> (mining::View, i64) {
    let close = start + 45_000;
    assert_eq!(advance(c, id, close).await.phase, Phase::SafetyDelay);
    let at = close + SAFETY_MS;
    (advance(c, id, at).await, at)
}

async fn pick(c: &mut SqliteConnection, user: i64, slot: u8, at: i64) -> Pick {
    mining::pick(c, user, slot, at, at, Some(OBS))
        .await
        .unwrap()
}

fn json(v: &mining::View) -> Value {
    serde_json::to_value(v).unwrap()
}

#[tokio::test]
async fn rules_are_checked() {
    let ok = config();
    ok.check().unwrap();
    let bad = [
        Config {
            entry_fee_qc: 1_000,
            ..config()
        }, // fee not below a QC prize
        Config {
            entry_fee_qc: -1,
            ..config()
        },
        Config {
            penalty_qc: 100_001,
            ..config()
        },
        Config {
            lobby_seconds: 14,
            ..config()
        },
        Config {
            round_seconds: 181,
            ..config()
        },
        Config {
            prize: Reward {
                kind: RewardKind::Tickets,
                amount: 1_001,
            },
            ..config()
        },
        Config {
            prize: Reward {
                kind: RewardKind::Qc,
                amount: 0,
            },
            ..config()
        },
    ];
    for cfg in bad {
        assert_eq!(
            cfg.check().unwrap_err().code,
            ErrorCode::InvalidArgument,
            "{cfg:?}"
        );
    }
    // A Tickets prize may cost more QC than its ticket count.
    Config {
        entry_fee_qc: 500,
        prize: Reward {
            kind: RewardKind::Tickets,
            amount: 5,
        },
        ..config()
    }
    .check()
    .unwrap();
}

#[tokio::test]
async fn finding_the_nugget_ends_the_game_and_pays_only_the_finders() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(), 4).await;
    for &p in &u {
        assert_eq!(qc(&mut c, p).await, 900, "fee charged on joining");
    }
    let start = T0 + 60_000;
    let v = advance(&mut c, &id, start).await;
    assert_eq!(v.phase, Phase::Running);
    // Secrecy: no rock before the reveal.
    assert!(
        json(&v)["asteroids"]
            .as_array()
            .unwrap()
            .iter()
            .all(|a| a["content"] == "hidden")
    );
    let b = board(&mut c).await;
    assert_eq!(b.iter().filter(|r| *r == "nugget").count(), 1);
    assert_eq!(b.iter().filter(|r| *r == "quantanium").count(), 2);
    assert_eq!(b.iter().filter(|r| *r == "empty").count(), 3);

    let nugget = slot_of(&mut c, "nugget").await;
    let trap = slot_of(&mut c, "quantanium").await;
    assert_eq!(
        pick(&mut c, u[0], nugget, start + 1_000).await,
        Pick::Applied
    );
    assert_eq!(
        pick(&mut c, u[1], nugget, start + 2_000).await,
        Pick::Applied
    );
    assert_eq!(pick(&mut c, u[2], trap, start + 3_000).await, Pick::Applied);
    // u[3] never picks.
    let (v, _) = reveal(&mut c, &id, start).await;
    assert_eq!(v.phase, Phase::Finished);
    assert_eq!(v.end, Some(End::Nugget));
    assert_eq!(qc(&mut c, u[0]).await, 1_900, "full prize to each finder");
    assert_eq!(qc(&mut c, u[1]).await, 1_900);
    assert_eq!(qc(&mut c, u[2]).await, 850, "Quantanium penalty, no prize");
    assert_eq!(qc(&mut c, u[3]).await, 900, "no pick: out, no penalty");
    let j = json(&v);
    assert_eq!(j["roundWinners"].as_array().unwrap().len(), 2);
    assert_eq!(j["asteroids"][usize::from(nugget - 1)]["content"], "gold");
    assert_eq!(j["asteroids"][usize::from(nugget - 1)]["minersCount"], 2);
    // Stepping a finished game changes nothing.
    let again = advance(&mut c, &id, start + 300_000).await;
    assert_eq!(
        again,
        mining::info(&mut c, start + 300_000)
            .await
            .unwrap()
            .unwrap()
    );
    assert_eq!(qc(&mut c, u[0]).await, 1_900);
}

#[tokio::test]
async fn three_rounds_without_the_nugget_pay_the_consolation_to_survivors() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let cfg = Config {
        consolation: Reward {
            kind: RewardKind::Tickets,
            amount: 2,
        },
        ..config()
    };
    let (id, u) = lobby(&mut c, cfg, 2).await;
    let mut start = T0 + 60_000;
    advance(&mut c, &id, start).await;
    for round in 1..=3 {
        let empty = slot_of(&mut c, "empty").await;
        // The first pick counts; the second is ignored.
        assert_eq!(
            mining::pick(&mut c, u[0], empty, start + 1, start + 1, Some(OBS))
                .await
                .unwrap(),
            Pick::Applied
        );
        let other = if empty == 1 { 2 } else { 1 };
        assert_eq!(
            mining::pick(&mut c, u[0], other, start + 2, start + 2, Some(OBS))
                .await
                .unwrap(),
            Pick::Ignored
        );
        if round == 1 {
            // u[1] picks a trap in round 1: out with the penalty.
            let trap = slot_of(&mut c, "quantanium").await;
            mining::pick(&mut c, u[1], trap, start + 3, start + 3, Some(OBS))
                .await
                .unwrap();
        } else {
            // Out players' picks no longer count.
            assert_eq!(
                mining::pick(&mut c, u[1], 1, start + 3, start + 3, Some(OBS))
                    .await
                    .unwrap(),
                Pick::Ignored
            );
        }
        let (v, at) = reveal(&mut c, &id, start).await;
        if round < 3 {
            assert_eq!(v.phase, Phase::Reveal);
            start = at + REVEAL_MS;
            let next = advance(&mut c, &id, start).await;
            assert_eq!(next.phase, Phase::Running);
            assert_eq!(json(&next)["round"], round + 1);
        } else {
            assert_eq!(v.end, Some(End::Consolation));
        }
    }
    assert_eq!(
        tickets(&mut c, u[0]).await,
        2,
        "consolation to the survivor"
    );
    assert_eq!(tickets(&mut c, u[1]).await, 0);
    assert_eq!(qc(&mut c, u[1]).await, 850);
}

#[tokio::test]
async fn everybody_out_pays_nobody_and_keeps_the_fees() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(), 1).await;
    let start = T0 + 60_000;
    advance(&mut c, &id, start).await;
    let trap = slot_of(&mut c, "quantanium").await;
    mining::pick(&mut c, u[0], trap, start + 1, start + 1, Some(OBS))
        .await
        .unwrap();
    let (v, _) = reveal(&mut c, &id, start).await;
    assert_eq!(v.end, Some(End::AllEliminated));
    assert_eq!(qc(&mut c, u[0]).await, 850);
}

#[tokio::test]
async fn the_penalty_never_takes_more_than_the_balance() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let cfg = Config {
        entry_fee_qc: 0,
        ..config()
    };
    let view = mining::open(&mut c, cfg, OBS, T0).await.unwrap();
    let poor = miner(&mut c, 1, 30).await;
    let broke = miner(&mut c, 2, 0).await;
    for u in [poor, broke] {
        assert_eq!(
            mining::join(&mut c, u, "M", OBS, T0 + 1).await.unwrap(),
            Join::Joined
        );
    }
    let start = T0 + 60_000;
    advance(&mut c, &view.id, start).await;
    let trap = slot_of(&mut c, "quantanium").await;
    for u in [poor, broke] {
        mining::pick(&mut c, u, trap, start + 1, start + 1, Some(OBS))
            .await
            .unwrap();
    }
    reveal(&mut c, &view.id, start).await;
    assert_eq!(qc(&mut c, poor).await, 0, "30 QC taken, not 50");
    assert_eq!(qc(&mut c, broke).await, 0);
}

#[tokio::test]
async fn picks_count_only_inside_the_round_and_the_observation() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(), 3).await;
    let outsider = miner(&mut c, 9, 1_000).await;
    // Too late to join once the lobby has closed.
    assert_eq!(
        mining::join(&mut c, outsider, "X", OBS, T0 + 60_000)
            .await
            .unwrap(),
        Join::Closed
    );
    // No round yet: a pick is plain chat.
    assert_eq!(
        mining::pick(&mut c, u[0], 1, T0 + 2, T0 + 2, Some(OBS))
            .await
            .unwrap(),
        Pick::NotPlaying
    );
    let start = T0 + 60_000;
    advance(&mut c, &id, start).await;
    let close = start + 45_000;
    assert_eq!(
        mining::pick(&mut c, outsider, 1, start + 1, start + 1, Some(OBS))
            .await
            .unwrap(),
        Pick::NotPlaying
    );
    assert_eq!(
        mining::pick(&mut c, u[0], 7, start + 1, start + 1, Some(OBS))
            .await
            .unwrap(),
        Pick::NotPlaying
    );
    let other = Observation {
        generation: 8,
        since: start,
    };
    assert_eq!(
        mining::pick(&mut c, u[0], 1, start + 1, start + 1, Some(other))
            .await
            .unwrap(),
        Pick::Ignored
    );
    assert_eq!(
        mining::pick(&mut c, u[0], 1, start + 1, start + 1, None)
            .await
            .unwrap(),
        Pick::Ignored
    );
    // Sent at the close: too late. Sent just before, arriving in the
    // safety delay: counts.
    assert_eq!(
        mining::pick(&mut c, u[1], 1, close, close, Some(OBS))
            .await
            .unwrap(),
        Pick::Ignored
    );
    advance(&mut c, &id, close).await;
    assert_eq!(
        mining::pick(&mut c, u[2], 1, close - 1, close + SAFETY_MS - 1, Some(OBS))
            .await
            .unwrap(),
        Pick::Applied
    );
}

#[tokio::test]
async fn cancelling_refunds_every_fee_once() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    // The streamer cancels in round 1.
    let (id, u) = lobby(&mut c, config(), 2).await;
    advance(&mut c, &id, T0 + 60_000).await;
    let v = mining::cancel(&mut c, &id, T0 + 61_000).await.unwrap();
    assert_eq!((v.phase, v.end), (Phase::Cancelled, Some(End::Owner)));
    for &p in &u {
        assert_eq!(qc(&mut c, p).await, 1_000);
    }
    assert!(mining::cancel(&mut c, &id, T0 + 62_000).await.is_err());
    // A stream drop (the host no longer binds the game) refunds too.
    let view = mining::open(&mut c, config(), OBS, T0 + 100_000)
        .await
        .unwrap();
    let late = miner(&mut c, 20, 500).await;
    mining::join(&mut c, late, "L", OBS, T0 + 100_001)
        .await
        .unwrap();
    assert_eq!(qc(&mut c, late).await, 400);
    let v = mining::step(&mut c, None, T0 + 100_002)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(v.end, Some(End::Offline));
    assert_eq!(qc(&mut c, late).await, 500);
    mining::step(&mut c, None, T0 + 100_003).await.unwrap();
    assert_eq!(qc(&mut c, late).await, 500, "refunded once");
    // Nobody joined.
    let view2 = mining::open(&mut c, config(), OBS, T0 + 200_000)
        .await
        .unwrap();
    let v = advance(&mut c, &view2.id, T0 + 260_000).await;
    assert_eq!(v.end, Some(End::NoPlayers));
    let _ = view;
}

#[tokio::test]
async fn an_ineligible_finder_is_skipped_and_the_others_are_paid() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(), 2).await;
    let start = T0 + 60_000;
    advance(&mut c, &id, start).await;
    let nugget = slot_of(&mut c, "nugget").await;
    for &p in &u {
        mining::pick(&mut c, p, nugget, start + 1, start + 1, Some(OBS))
            .await
            .unwrap();
    }
    set_quarantine(&mut c, u[1], true, "q-m", "test", "owner", start + 2)
        .await
        .unwrap();
    let (v, _) = reveal(&mut c, &id, start).await;
    assert_eq!(v.end, Some(End::Nugget));
    assert_eq!(qc(&mut c, u[0]).await, 1_900);
    assert_eq!(qc(&mut c, u[1]).await, 900, "quarantined: not paid");
}

#[tokio::test]
async fn only_one_game_takes_entries() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, _) = lobby(&mut c, config(), 1).await;
    assert_eq!(
        suit_games::lobby::open_lobby(&mut c).await.unwrap(),
        Some(suit_games::lobby::Game::Mining)
    );
    let busy = mining::open(&mut c, config(), OBS, T0 + 5)
        .await
        .unwrap_err();
    assert_eq!(busy.code, ErrorCode::GameActive);
    let coin = suit_games::open_coin(&mut c, RewardKind::Qc, 10, 20, T0 + 5)
        .await
        .unwrap_err();
    assert_eq!(coin.code, ErrorCode::GameActive);
    mining::cancel(&mut c, &id, T0 + 6).await.unwrap();
    suit_games::open_coin(&mut c, RewardKind::Qc, 10, 20, T0 + 7)
        .await
        .unwrap();
    let busy = mining::open(&mut c, config(), OBS, T0 + 8)
        .await
        .unwrap_err();
    assert_eq!(busy.code, ErrorCode::GameActive);
}

/// The console and the OBS page read this JSON (tests/unit/suit-desktop-
/// mining-ipc.test.ts). Regenerate with `UPDATE_MINING_FIXTURE=1`.
#[tokio::test]
async fn the_running_view_matches_the_shared_fixture() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(), 2).await;
    let start = T0 + 60_000;
    advance(&mut c, &id, start).await;
    mining::pick(&mut c, u[0], 2, start + 1_000, start + 1_000, Some(OBS))
        .await
        .unwrap();
    let view = mining::info(&mut c, start + 15_000).await.unwrap().unwrap();
    let mut status = serde_json::json!({ "live": true, "mining": view });
    status["mining"]["id"] = "00000000-0000-4000-8000-000000000000".into();
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/suit-mining-ipc.json"
    );
    if std::env::var_os("UPDATE_MINING_FIXTURE").is_some() {
        std::fs::write(path, serde_json::to_string_pretty(&status).unwrap() + "\n").unwrap();
    }
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert_eq!(status, fixture);
}
