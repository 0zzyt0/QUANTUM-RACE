use serde_json::Value;
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::DataEnvironment;
use suit_db::{OpenOptions, open_database};
use suit_economy::{Op, balances, credit_qc, ensure_rules, set_quarantine};
use suit_games::RewardKind;
use suit_games::datahack::{self as dh, Config, End, Join, Phase, Play, Rules, Source, View};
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
async fn player(c: &mut SqliteConnection, n: i64, qc: i64) -> i64 {
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(format!("{}", 4000 + n))
    .bind(format!("player{n}"))
    .bind(format!("Player{n}"))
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

const START: i64 = T0 + 15_000;
const LIMIT: i64 = START + dh::DURATION_MS;
fn config(prize_kind: RewardKind) -> Config {
    Config {
        rules: Rules {
            entry_cost_qc: 50,
            prize_kind,
            prize_amount: if prize_kind == RewardKind::Qc { 900 } else { 3 },
        },
        lobby_seconds: 15,
        safety_seconds: 3,
        category: "Space".into(),
    }
}
async fn tick(p: &SqlitePool, id: &str, at: i64) -> View {
    dh::guarded_step(p, Some((id, OBS.generation)), || Some(7), || at)
        .await
        .unwrap()
        .unwrap()
}
fn public(v: &View) -> Value {
    let value = serde_json::to_value(v).unwrap();
    if v.phase != Phase::Finished {
        assert!(!value.to_string().contains("ORBITA"));
        assert!(value["winnerDisplayName"].is_null());
        assert!(value["revealedWord"].is_null());
    }
    value
}
async fn start(p: &SqlitePool, c: &mut SqliteConnection, kind: RewardKind) -> (String, i64) {
    let u = player(c, 1, 100).await;
    let v = dh::open(
        c,
        config(kind),
        Source::Bank("\u{feff}Órbita\r\n\norbita".into()),
        OBS,
        T0,
    )
    .await
    .unwrap();
    public(&v);
    assert_eq!(
        dh::join(c, u, "Ada", OBS, T0 + 1).await.unwrap(),
        Join::Joined(50)
    );
    assert_eq!(
        dh::join(c, u, "Ada", OBS, T0 + 2).await.unwrap(),
        Join::Ignored
    );
    assert_eq!(qc(c, u).await, 50);
    let running = tick(p, &v.id, START).await;
    assert_eq!(public(&running)["maskedPattern"], "______");
    (v.id, u)
}
async fn play(c: &mut SqliteConnection, u: i64, cmd: &str, at: i64) -> Play {
    dh::play(c, u, cmd, at, at + 10, Some(OBS)).await.unwrap()
}
#[tokio::test]
async fn letter_miss_is_free_but_two_wrong_guesses_end_the_game_without_refund() {
    let (_d, p) = pool().await;
    let mut c = p.acquire().await.unwrap();
    let (id, u) = start(&p, &mut c, RewardKind::Qc).await;
    let t = START + 90_000;
    assert_eq!(play(&mut c, u, "!letra X", t).await, Play::Applied);
    assert_eq!(play(&mut c, u, "!hack luna", t + 50).await, Play::Applied);
    let v = public(&tick(&p, &id, t + 100).await);
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../tests/fixtures/suit-datahack-ipc.json"
    ))
    .unwrap();
    let mut snapshot = v.clone();
    snapshot["id"] = Value::from("fixture");
    assert_eq!(snapshot, fixture["datahack"]);
    assert_eq!(v["wildcardsUsed"], 1);
    assert_eq!(v["recentAttempts"][0]["guess"], "♥ 1/2");
    assert!(!v.to_string().contains("luna"));
    assert_eq!(
        play(&mut c, u, "!hack planeta", t + 150).await,
        Play::Applied
    );
    assert_eq!(
        play(&mut c, u, "!hack orbita", t + 180).await,
        Play::Ignored
    );
    public(&dh::info(&mut c, t + 200).await.unwrap().unwrap());
    for at in [t + 250, LIMIT + 5000] {
        let v = tick(&p, &id, at).await;
        assert_eq!(v.end, Some(End::NoWinner));
        assert_eq!(public(&v)["revealedWord"], "ORBITA");
        assert_eq!(qc(&mut c, u).await, 50);
        assert_eq!(tickets(&mut c, u).await, 0);
    }
    assert!(dh::cancel(&mut c, &id, LIMIT + 6000).await.is_err());
}
#[tokio::test]
async fn only_on_time_guesses_get_grace_and_one_full_prize() {
    for kind in [RewardKind::Qc, RewardKind::Tickets] {
        let (_d, p) = pool().await;
        let mut c = p.acquire().await.unwrap();
        let (id, u) = start(&p, &mut c, kind).await;
        assert_eq!(tick(&p, &id, LIMIT).await.phase, Phase::SafetyDelay);
        assert_eq!(play(&mut c, u, "!hack orbita", LIMIT).await, Play::Ignored);
        assert_eq!(
            dh::play(&mut c, u, "!hack orbita", LIMIT - 1, LIMIT + 500, Some(OBS))
                .await
                .unwrap(),
            Play::Applied
        );
        public(&dh::info(&mut c, LIMIT + 510).await.unwrap().unwrap());
        for at in [LIMIT + 600, LIMIT + 4000] {
            let v = tick(&p, &id, at).await;
            assert_eq!(v.end, Some(End::Solved));
            assert_eq!(public(&v)["winnerDisplayName"], "Ada");
            assert_eq!(
                (qc(&mut c, u).await, tickets(&mut c, u).await),
                if kind == RewardKind::Qc {
                    (950, 0)
                } else {
                    (50, 3)
                }
            );
        }
    }
}
#[tokio::test]
async fn timeout_keeps_entry_and_awards_nothing() {
    let (_d, p) = pool().await;
    let mut c = p.acquire().await.unwrap();
    let (id, u) = start(&p, &mut c, RewardKind::Tickets).await;
    assert_eq!(
        dh::play(
            &mut c,
            u,
            "!hack orbita",
            LIMIT - 1,
            LIMIT + 3000,
            Some(OBS)
        )
        .await
        .unwrap(),
        Play::Ignored
    );
    assert_eq!(tick(&p, &id, LIMIT + 3000).await.end, Some(End::NoWinner));
    assert_eq!(qc(&mut c, u).await, 50);
    assert_eq!(tickets(&mut c, u).await, 0);
}
#[tokio::test]
async fn stale_cancel_restart_and_rollback_on_stream_drop() {
    use std::sync::atomic::{AtomicBool, Ordering};
    for mode in 0..4 {
        let (_d, p) = pool().await;
        let mut c = p.acquire().await.unwrap();
        let (id, u) = start(&p, &mut c, RewardKind::Qc).await;
        assert!(dh::cancel(&mut c, "old", START + 1).await.is_err());
        let at = START + 100;
        let v = match mode {
            0 => dh::cancel(&mut c, &id, at).await.unwrap(),
            1 => dh::guarded_step(&p, None, || Some(7), || at)
                .await
                .unwrap()
                .unwrap(),
            2 => {
                play(&mut c, u, "!hack orbita", START + 1).await;
                let first = AtomicBool::new(true);
                dh::guarded_step(
                    &p,
                    Some((&id, 7)),
                    || first.swap(false, Ordering::SeqCst).then_some(7),
                    || at,
                )
                .await
                .unwrap()
                .unwrap()
            }
            _ => {
                play(&mut c, u, "!hack orbita", START + 1).await;
                set_quarantine(&mut c, u, true, "quarantine", "test", "owner", at - 1)
                    .await
                    .unwrap();
                tick(&p, &id, at).await
            }
        };
        assert_eq!(v.phase, Phase::Cancelled);
        public(&v);
        assert_eq!(tick(&p, &id, at + 1).await.phase, Phase::Cancelled);
        assert_eq!(qc(&mut c, u).await, 100);
    }
}
#[tokio::test]
async fn invalid_bank_and_unfunded_joins_have_no_side_effects() {
    use suit_games::lobby::{Game, ensure_can_open};
    let (_d, p) = pool().await;
    let mut c = p.acquire().await.unwrap();
    let cfg = config(RewardKind::Qc);
    for raw in ["", "\n ", "ORBITA\n?!", "ABBA"] {
        assert!(
            dh::open(&mut c, cfg.clone(), Source::Bank(raw.into()), OBS, T0)
                .await
                .is_err()
        );
        assert!(dh::info(&mut c, T0).await.unwrap().is_none());
    }
    let v = dh::open(&mut c, cfg, Source::Manual("ORBITA".into()), OBS, T0)
        .await
        .unwrap();
    for g in [
        Game::Coin,
        Game::Mining,
        Game::Quiz,
        Game::Race,
        Game::DataHack,
    ] {
        assert!(ensure_can_open(&mut c, g).await.is_err());
    }
    let u = player(&mut c, 1, 49).await;
    assert_eq!(
        dh::join(&mut c, u, "Ada", OBS, T0 + 1).await.unwrap(),
        Join::NotEnoughQc(50)
    );
    assert_eq!(tick(&p, &v.id, START).await.end, Some(End::NoPlayers));
    assert_eq!(qc(&mut c, u).await, 49);
}
