//! SQP-004a acceptance tests: chat wallet commands against a real database.

use sqlx::SqlitePool;
use suit_commands::{ChatMessage, Delivery, Lang, LiveGate, Response, Router};
use suit_core::DataEnvironment;
use suit_db::{OpenOptions, open_database};
use suit_economy::{Op, balances, credit_qc, set_quarantine};

const T0: i64 = 1_765_700_000_000;

struct Env {
    _dir: tempfile::TempDir,
    pool: SqlitePool,
    router: Router,
    /// The stream's live observations; tests start inside one.
    gate: LiveGate,
    seq: u32,
}

async fn env(environment: DataEnvironment) -> Env {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), environment);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let gate = LiveGate::new();
    gate.open(T0 - 60_000);
    Env {
        _dir: dir,
        pool: db.pool,
        router: Router::default().with_live(gate.subscribe()),
        gate,
        seq: 0,
    }
}

impl Env {
    fn msg(&mut self, twitch_id: &str, text: &str, at: i64) -> ChatMessage {
        self.seq += 1;
        ChatMessage {
            message_id: format!("m{}", self.seq),
            twitch_user_id: twitch_id.into(),
            login: format!("Pilot{twitch_id}"),
            display_name: format!("Pilot{twitch_id}"),
            text: text.into(),
            sent_at: at,
            received_at: at + 300,
        }
    }

    async fn say(&mut self, twitch_id: &str, text: &str, at: i64) -> Option<Response> {
        let m = self.msg(twitch_id, text, at);
        self.router.handle(&self.pool, &m).await.unwrap()
    }

    async fn text(&mut self, twitch_id: &str, text: &str, at: i64) -> Option<String> {
        self.say(twitch_id, text, at).await.map(|r| r.text)
    }

    async fn user(&self, twitch_id: &str) -> i64 {
        sqlx::query_scalar("SELECT id FROM users WHERE twitch_user_id = ?")
            .bind(twitch_id)
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }

    /// A follower who has chatted once, holding `qc`.
    async fn follower(&mut self, twitch_id: &str, qc: i64) -> i64 {
        self.say(twitch_id, "!cartera", T0 - 60_000).await;
        let id = self.user(twitch_id).await;
        sqlx::query("UPDATE users SET is_follower = 1 WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .unwrap();
        if qc > 0 {
            let mut c = self.pool.acquire().await.unwrap();
            let op = Op {
                event_id: &format!("seed-{twitch_id}"),
                actor: "test",
                source: "presence",
                reason: None,
                at: T0 - 60_000,
            };
            credit_qc(&mut c, id, qc, op).await.unwrap();
        }
        id
    }

    async fn receipts(&self) -> Vec<(String, String)> {
        sqlx::query_as("SELECT message_id, outcome FROM twitch_event_receipts ORDER BY rowid")
            .fetch_all(&self.pool)
            .await
            .unwrap()
    }

    async fn wallet(&self, user: i64) -> (i64, i64) {
        let mut c = self.pool.acquire().await.unwrap();
        let w = balances(&mut c, user).await.unwrap();
        (w.qc, w.tickets)
    }
}

#[tokio::test]
async fn canjear_5_in_chat() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("101", 17_500).await;
    let r = e.say("101", "!canjear 5", T0).await.unwrap();
    assert_eq!(
        r.text,
        "@pilot101 has canjeado 5 Tickets por 5000 QC. Ahora tienes 5 Tickets y 12.500 QC."
    );
    assert_eq!(
        r.delivery,
        Delivery::Chat {
            reply_to: Some(format!("m{}", e.seq))
        }
    );
    assert_eq!(e.wallet(id).await, (12_500, 5));
    assert_eq!(
        e.receipts().await,
        vec![(format!("chat:m{}", e.seq), "applied".to_owned())]
    );

    // The same message delivered twice is applied once and answered once.
    let again = ChatMessage {
        message_id: format!("m{}", e.seq),
        ..e.msg("101", "!canjear 5", T0)
    };
    assert_eq!(e.router.handle(&e.pool, &again).await.unwrap(), None);
    assert_eq!(e.wallet(id).await, (12_500, 5));

    assert_eq!(
        e.text("101", "!cartera", T0 + 1).await.unwrap(),
        "@pilot101 tienes 12.500 QC y 5 Tickets. 1 Ticket = 1000 QC (!canjear N)."
    );
    // `!canjear` with no number buys one; `!reclamar` is an alias.
    e.say("101", "!reclamar", T0 + 2).await.unwrap();
    assert_eq!(e.wallet(id).await, (11_500, 6));
}

/// Owner decision, 2026-12-14: no redemption while the stream is offline.
#[tokio::test]
async fn canjear_offline_is_refused_and_recorded() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("301", 9_000).await;
    e.gate.close();
    let offline = e.msg("301", "!canjear 2", T0);
    let resp = e.router.handle(&e.pool, &offline).await.unwrap().unwrap();
    assert_eq!(
        resp.text,
        "@pilot301 los canjes solo están disponibles durante el directo."
    );
    assert_eq!(e.wallet(id).await, (9_000, 0));
    assert_eq!(
        e.receipts().await,
        vec![(format!("chat:m{}", e.seq), "ignored".to_owned())]
    );
    // The same message delivered again once live is still not applied.
    e.gate.open(T0 - 1);
    assert_eq!(e.router.handle(&e.pool, &offline).await.unwrap(), None);
    assert_eq!(e.wallet(id).await, (9_000, 0));
    // !cartera is not a redemption and keeps working offline.
    e.gate.close();
    let cartera = e.msg("301", "!cartera", T0 + 1);
    assert!(e.router.handle(&e.pool, &cartera).await.unwrap().is_some());
}

#[tokio::test]
async fn non_followers_have_no_wallet() {
    let mut e = env(DataEnvironment::Demo).await;
    let expected = "@pilot202 no eres seguidor del canal: síguelo para tener tu cartera de QC y Tickets. \
                    Sin seguir solo puedes entrar en los sorteos públicos.";
    assert_eq!(e.text("202", "!monedero", T0).await.unwrap(), expected);
    assert_eq!(e.text("202", "!canjear 1", T0).await.unwrap(), expected);
    assert_eq!(e.receipts().await.len(), 1);
    assert_eq!(e.receipts().await[0].1, "ignored");
}

#[tokio::test]
async fn quarantine_blocks_canjear_with_one_notice_per_10_minutes() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("303", 9_000).await;
    {
        let mut c = e.pool.acquire().await.unwrap();
        set_quarantine(&mut c, id, true, "q1", "bot account", "owner", T0)
            .await
            .unwrap();
    }
    let r = e.say("303", "!canjear 2", T0).await.unwrap();
    assert!(
        r.text.starts_with("@pilot303 tu cuenta está en cuarentena"),
        "{}",
        r.text
    );
    assert_eq!(
        r.delivery,
        Delivery::Whisper {
            to_user_id: "303".into(),
            fallback_reply_to: Some(format!("m{}", e.seq))
        }
    );
    assert_eq!(
        e.say("303", "!canjear 2", T0 + 60_000).await,
        None,
        "rate-limited"
    );
    assert!(
        e.say("303", "!canjear 2", T0 + 10 * 60_000 + 1)
            .await
            .is_some()
    );
    assert_eq!(e.wallet(id).await, (9_000, 0));
    assert!(e.receipts().await.iter().all(|(_, o)| o == "ignored"));
    // !cartera still answers, and says why the balance cannot be used.
    assert_eq!(
        e.text("303", "!cartera", T0).await.unwrap(),
        "@pilot303 tienes 9000 QC y 0 Tickets. Tu cuenta está en cuarentena: no puedes usarlos por ahora."
    );
}

#[tokio::test]
async fn blacklisted_viewers_get_silence() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("404", 5_000).await;
    sqlx::query("INSERT INTO application_settings (key, value_json, updated_at) VALUES ('earning_blacklist_v1', ?, ?)")
        .bind(r#"[{"login":"pilot404","twitchUserId":null,"at":1}]"#)
        .bind(T0)
        .execute(&e.pool)
        .await
        .unwrap();
    assert_eq!(e.say("404", "!cartera", T0 + 20_000).await, None);
    assert_eq!(e.say("404", "!canjear 1", T0).await, None);
    assert_eq!(e.wallet(id).await, (5_000, 0));
}

#[tokio::test]
async fn refusals_explain_themselves_and_spend_nothing() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("505", 2_500).await;
    assert_eq!(
        e.text("505", "!canjear 3", T0).await.unwrap(),
        "@pilot505 no tienes QC suficientes: 3 Tickets cuestan 3000 QC y tienes 2500 QC."
    );
    for bad in ["!canjear 0", "!canjear 101", "!canjear -1", "!canjear dos"] {
        assert_eq!(
            e.text("505", bad, T0).await.unwrap(),
            "@pilot505 indica una cantidad del 1 al 100, por ejemplo !canjear 5.",
            "{bad}"
        );
    }
    assert_eq!(e.wallet(id).await, (2_500, 0));
    assert_eq!(e.receipts().await.len(), 5);

    // Ticket earnings switched off by the streamer: paused, nothing spent.
    sqlx::query("INSERT INTO application_settings (key, value_json, updated_at) VALUES ('earning_controls', ?, ?)")
        .bind(r#"{"qp":true,"tickets":false}"#)
        .bind(T0)
        .execute(&e.pool)
        .await
        .unwrap();
    assert_eq!(
        e.text("505", "!canjear 1", T0).await.unwrap(),
        "@pilot505 los canjes de Tickets están pausados ahora mismo."
    );
    assert_eq!(e.receipts().await.last().unwrap().1, "paused");
    assert_eq!(e.wallet(id).await, (2_500, 0));
}

#[tokio::test]
async fn late_or_malformed_messages_change_nothing() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("606", 5_000).await;
    let mut late = e.msg("606", "!canjear 1", T0);
    late.received_at = T0 + 30_001;
    assert_eq!(e.router.handle(&e.pool, &late).await.unwrap(), None);
    assert_eq!(
        e.receipts().await,
        vec![(format!("chat:{}", late.message_id), "ignored".to_owned())]
    );
    assert_eq!(e.wallet(id).await, (5_000, 0));

    let users_before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&e.pool)
        .await
        .unwrap();
    assert_eq!(
        e.say("abc", "!cartera", T0).await,
        None,
        "non-numeric Twitch id"
    );
    assert_eq!(
        e.say("707", "hola !cartera", T0).await,
        None,
        "not a command"
    );
    let users_after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&e.pool)
        .await
        .unwrap();
    assert_eq!(users_before, users_after);
}

#[tokio::test]
async fn cartera_has_a_cooldown_and_english_works() {
    let mut e = env(DataEnvironment::Demo).await;
    e.follower("808", 10_000).await;
    e.router.lang = Lang::En;
    // The follower() helper already used !cartera at T0 - 60 s.
    assert_eq!(
        e.text("808", "!cartera", T0).await.unwrap(),
        "@pilot808 you have 10,000 QC and 0 Tickets. 1 Ticket = 1,000 QC (!canjear N)."
    );
    assert_eq!(e.say("808", "!cartera", T0 + 5_000).await, None);
    assert!(e.say("808", "!cartera", T0 + 10_000).await.is_some());
}

#[tokio::test]
async fn production_before_wallet_activation() {
    let mut e = env(DataEnvironment::Production).await;
    e.follower("909", 0).await;
    sqlx::query("INSERT INTO application_settings (key, value_json, updated_at) VALUES ('earning_controls', ?, ?)")
        .bind(r#"{"qp":true,"tickets":true}"#)
        .bind(T0 - 120_000)
        .execute(&e.pool)
        .await
        .unwrap();
    assert_eq!(
        e.text("909", "!canjear 1", T0).await.unwrap(),
        "@pilot909 la cartera de Tickets todavía no está activada."
    );
}

/// ChatGPT's #97 review: a message sent before the current observation
/// started (queued while offline, the stream went live meanwhile) never
/// spends. No backfill.
#[tokio::test]
async fn canjear_sent_before_the_observation_started_is_refused() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("401", 3_000).await;
    e.gate.close();
    let queued = e.msg("401", "!canjear 1", T0);
    e.gate.open(T0 + 1);
    let resp = e.router.handle(&e.pool, &queued).await.unwrap().unwrap();
    assert!(resp.text.contains("durante el directo"), "{}", resp.text);
    assert_eq!(e.wallet(id).await, (3_000, 0));
    assert_eq!(e.receipts().await[0].1, "ignored");
    // A message sent inside the new observation works.
    let later = e.msg("401", "!canjear 1", T0 + 2);
    e.router.handle(&e.pool, &later).await.unwrap();
    assert_eq!(e.wallet(id).await, (2_000, 1));
}

/// Holds every pooled connection, so the router waits on the database.
async fn hold_pool(pool: &SqlitePool) -> Vec<sqlx::pool::PoolConnection<sqlx::Sqlite>> {
    let mut held = Vec::new();
    for _ in 0..4 {
        held.push(pool.acquire().await.unwrap());
    }
    held
}

/// ChatGPT's #97 review: the observation ends (or a new one starts) while
/// the command waits for SQLite. The final check under the write lock
/// refuses it: nothing spent, an `ignored` receipt, the offline answer.
#[tokio::test]
async fn canjear_is_refused_if_the_observation_changes_before_the_decision() {
    for reopen in [false, true] {
        let mut e = env(DataEnvironment::Demo).await;
        let id = e.follower("501", 3_000).await;
        let m = e.msg("501", "!canjear 1", T0);
        let held = hold_pool(&e.pool).await;
        let pool = e.pool.clone();
        let mut router = std::mem::take(&mut e.router);
        let task = tokio::spawn(async move {
            let r = router.handle(&pool, &m).await;
            (router, r)
        });
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        e.gate.close();
        if reopen {
            e.gate.open(T0 - 1);
        }
        drop(held);
        let (router, r) = task.await.unwrap();
        e.router = router;
        let text = r.unwrap().unwrap().text;
        assert!(
            text.contains("durante el directo"),
            "reopen={reopen}: {text}"
        );
        assert_eq!(e.wallet(id).await, (3_000, 0), "reopen={reopen}");
        assert_eq!(e.receipts().await.len(), 1);
        assert_eq!(e.receipts().await[0].1, "ignored");
    }
}

/// Without a host the gate is closed: a router that was never given live
/// observations refuses every redemption.
#[tokio::test]
async fn a_router_without_a_live_source_refuses_redemptions() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("601", 3_000).await;
    e.router = Router::default();
    let m = e.msg("601", "!canjear 1", T0);
    let resp = e.router.handle(&e.pool, &m).await.unwrap().unwrap();
    assert!(resp.text.contains("durante el directo"));
    assert_eq!(e.wallet(id).await, (3_000, 0));
}

/// ChatGPT's #97 recheck: a lost live source (every LiveGate dropped) is
/// closed, before handling and while the command waits on SQLite.
#[tokio::test]
async fn a_lost_live_source_never_spends() {
    for during_wait in [false, true] {
        let mut e = env(DataEnvironment::Demo).await;
        let id = e.follower("701", 3_000).await;
        let m = e.msg("701", "!canjear 1", T0);
        let gate = std::mem::take(&mut e.gate);
        if !during_wait {
            drop(gate);
            let text = e.router.handle(&e.pool, &m).await.unwrap().unwrap().text;
            assert!(text.contains("durante el directo"), "{text}");
        } else {
            let held = hold_pool(&e.pool).await;
            let pool = e.pool.clone();
            let mut router = std::mem::take(&mut e.router);
            let task = tokio::spawn(async move {
                let r = router.handle(&pool, &m).await;
                (router, r)
            });
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            drop(gate);
            drop(held);
            let (router, r) = task.await.unwrap();
            e.router = router;
            let text = r.unwrap().unwrap().text;
            assert!(text.contains("durante el directo"), "{text}");
        }
        assert_eq!(e.wallet(id).await, (3_000, 0), "during_wait={during_wait}");
        assert_eq!(e.receipts().await.len(), 1);
        assert_eq!(e.receipts().await[0].1, "ignored");
    }
}

/// ChatGPT's SQP-008b reproduction: another writer holds the SQLite lock
/// while `!canjear` waits, then the stream ends. The router must still
/// refuse with an ignored receipt and the offline reply, never `BUSY`.
#[tokio::test]
async fn canjear_waits_for_another_writer_then_refuses_after_the_stream_ends() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("765", 3_000).await;
    let m = e.msg("765", "!canjear 1", T0);
    let lock = e.pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let (answer, ()) = tokio::join!(biased; e.router.handle(&e.pool, &m), async {
        tokio::time::sleep(std::time::Duration::from_millis(75)).await;
        e.gate.close();
        lock.commit().await.unwrap();
    });
    let text = answer.unwrap().unwrap().text;
    assert!(text.contains("durante el directo"), "{text}");
    assert_eq!(e.wallet(id).await, (3_000, 0));
    assert_eq!(e.receipts().await.len(), 1);
    assert_eq!(e.receipts().await[0].1, "ignored");
}

/// The same wait while the stream stays live: one spend, once.
#[tokio::test]
async fn canjear_waits_for_another_writer_then_spends_while_live() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = e.follower("766", 3_000).await;
    let m = e.msg("766", "!canjear 1", T0);
    let lock = e.pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let (answer, ()) = tokio::join!(biased; e.router.handle(&e.pool, &m), async {
        tokio::time::sleep(std::time::Duration::from_millis(75)).await;
        lock.commit().await.unwrap();
    });
    answer.unwrap().unwrap();
    assert_eq!(e.wallet(id).await, (2_000, 1));
    let again = e.router.handle(&e.pool, &m).await.unwrap();
    assert!(again.is_none(), "a duplicate delivery is answered once");
    assert_eq!(e.wallet(id).await, (2_000, 1));
}

/// SQP-028: opens a Cara o Cruz round at T0 for 30 s.
async fn open_coin_round(e: &Env) {
    let mut c = e.pool.acquire().await.unwrap();
    suit_economy::ensure_rules(&mut c, T0 - 120_000)
        .await
        .unwrap();
    suit_games::open_coin(&mut c, suit_games::RewardKind::Qc, 100, 30, T0)
        .await
        .unwrap();
}

async fn coin_counts(e: &Env) -> (i64, i64) {
    let mut c = e.pool.acquire().await.unwrap();
    let v = suit_games::coin_info(&mut c).await.unwrap().unwrap();
    (v.heads, v.tails)
}

#[tokio::test]
async fn cara_and_cruz_vote_once_silently_while_live() {
    let mut e = env(DataEnvironment::Demo).await;
    e.follower("801", 0).await;
    e.follower("802", 0).await;
    open_coin_round(&e).await;
    assert_eq!(
        e.say("801", "!cara", T0 + 1_000).await,
        None,
        "no chat reply"
    );
    assert_eq!(e.say("801", "!cruz", T0 + 2_000).await, None);
    assert_eq!(e.say("802", "!CRUZ vamos", T0 + 3_000).await, None);
    // A non-follower who only chats now: not counted.
    assert_eq!(e.say("803", "!cara", T0 + 4_000).await, None);
    assert_eq!(
        coin_counts(&e).await,
        (1, 1),
        "first vote only, followers only"
    );
    assert!(e.receipts().await.is_empty(), "votes write no receipts");
}

#[tokio::test]
async fn votes_count_only_inside_the_live_observation() {
    let mut e = env(DataEnvironment::Demo).await;
    e.follower("811", 0).await;
    e.follower("812", 0).await;
    e.follower("813", 0).await;
    open_coin_round(&e).await;
    e.gate.close();
    assert_eq!(e.say("811", "!cara", T0 + 1_000).await, None);
    // Sent before the new observation was verified.
    let queued = e.msg("812", "!cara", T0 + 2_000);
    e.gate.open(T0 + 2_001);
    assert_eq!(e.router.handle(&e.pool, &queued).await.unwrap(), None);
    // A late message (sent 31 s before it arrived) is ignored.
    let mut late = e.msg("813", "!cara", T0 + 3_000);
    late.received_at = T0 + 34_000;
    assert_eq!(e.router.handle(&e.pool, &late).await.unwrap(), None);
    assert_eq!(coin_counts(&e).await, (0, 0));
    assert_eq!(e.say("811", "!cruz", T0 + 4_000).await, None);
    assert_eq!(coin_counts(&e).await, (0, 1));
}

#[tokio::test]
async fn a_vote_is_dropped_if_the_observation_changes_before_commit() {
    for reopen in [false, true] {
        let mut e = env(DataEnvironment::Demo).await;
        e.follower("821", 0).await;
        open_coin_round(&e).await;
        let m = e.msg("821", "!cara", T0 + 1_000);
        let held = hold_pool(&e.pool).await;
        let pool = e.pool.clone();
        let mut router = std::mem::take(&mut e.router);
        let task = tokio::spawn(async move {
            let r = router.handle(&pool, &m).await;
            (router, r)
        });
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        e.gate.close();
        if reopen {
            e.gate.open(T0);
        }
        drop(held);
        let (router, r) = task.await.unwrap();
        e.router = router;
        assert_eq!(r.unwrap(), None);
        assert_eq!(coin_counts(&e).await, (0, 0), "reopen={reopen}");
    }
}

// SQP-032: !unirse pays the entry fee once; !turbo reaches the race host.

async fn open_race(e: &Env, fee: i64) -> String {
    use suit_games::race::proto::{PrizeKind, TrackSize};
    use suit_games::race::round::RaceConfig;
    let mut c = e.pool.acquire().await.unwrap();
    suit_economy::ensure_rules(&mut c, T0 - 120_000)
        .await
        .unwrap();
    let cfg = RaceConfig {
        system: "stanton".into(),
        variant: 0,
        size: TrackSize::Small,
        prize_kind: PrizeKind::Qc,
        prize_amount: 1_000,
        caja_label: None,
        entry_fee_qc: fee,
        lobby_seconds: 60,
        laps: 1,
        music_track: "auto".into(),
    };
    suit_games::race::round::open_race(&mut c, cfg, T0)
        .await
        .unwrap()
        .id
}

#[tokio::test]
async fn unirse_pays_the_fee_once_and_answers() {
    let mut e = env(DataEnvironment::Demo).await;
    let a = e.follower("901", 500).await;
    let poor = e.follower("902", 50).await;
    open_race(&e, 100).await;
    let t = e.text("901", "!unirse", T0 + 1_000).await.unwrap();
    assert!(t.contains("parrilla") && t.contains("100 QC"), "{t}");
    assert_eq!(e.wallet(a).await.0, 400);
    // A second !unirse: nothing more is charged, nothing said.
    assert_eq!(e.say("901", "!unirse", T0 + 2_000).await, None);
    assert_eq!(e.wallet(a).await.0, 400);
    let t = e.text("902", "!unirse", T0 + 3_000).await.unwrap();
    assert!(t.contains("100 QC") && t.contains("50 QC"), "{t}");
    assert_eq!(e.wallet(poor).await.0, 50);
    // A non-follower is told why.
    let t = e.text("903", "!unirse", T0 + 4_000).await.unwrap();
    assert!(t.contains("seguidor"), "{t}");
    let outcomes: Vec<_> = e.receipts().await.into_iter().map(|r| r.1).collect();
    assert_eq!(outcomes, ["applied", "ignored", "ignored", "ignored"]);
    // The same message twice (a replay) is handled once.
    let m = e.msg("904", "!unirse", T0 + 5_000);
    e.follower("904", 500).await;
    e.router.handle(&e.pool, &m).await.unwrap();
    e.router.handle(&e.pool, &m).await.unwrap();
    let u = e.user("904").await;
    assert_eq!(e.wallet(u).await.0, 400);
}

#[tokio::test]
async fn unirse_needs_the_live_observation() {
    let mut e = env(DataEnvironment::Demo).await;
    let a = e.follower("911", 500).await;
    open_race(&e, 100).await;
    e.gate.close();
    assert_eq!(e.say("911", "!unirse", T0 + 1_000).await, None);
    assert_eq!(e.wallet(a).await.0, 500);
    let mut c = e.pool.acquire().await.unwrap();
    let info = suit_games::race::round::race_info(&mut c)
        .await
        .unwrap()
        .unwrap();
    assert!(info.pilots.is_empty());
}

#[tokio::test]
async fn turbo_reaches_the_host_only_for_a_running_pilot() {
    let mut e = env(DataEnvironment::Demo).await;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    e.router = Router::default()
        .with_live(e.gate.subscribe())
        .with_turbo(tx);
    e.follower("921", 500).await;
    e.follower("922", 500).await;
    let id = open_race(&e, 0).await;
    e.say("921", "!unirse", T0 + 1_000).await;
    // Not running yet: nothing is sent.
    assert_eq!(e.say("921", "!turbo", T0 + 2_000).await, None);
    assert!(rx.try_recv().is_err());
    {
        let mut c = e.pool.acquire().await.unwrap();
        suit_games::race::round::start_countdown(&mut c, &id, T0 + 3_000)
            .await
            .unwrap();
        suit_games::race::round::mark_running(&mut c, &id, T0 + 13_000)
            .await
            .unwrap();
    }
    assert_eq!(e.say("921", "!turbo", T0 + 14_000).await, None, "silent");
    assert_eq!(
        rx.try_recv().unwrap(),
        suit_commands::TurboRequest {
            race_id: id.clone(),
            pilot_id: "p1".into()
        }
    );
    // The same IRC message delivered again does not spend another use.
    let replay = ChatMessage {
        message_id: format!("m{}", e.seq),
        ..e.msg("921", "!turbo", T0 + 14_000)
    };
    assert_eq!(e.router.handle(&e.pool, &replay).await.unwrap(), None);
    assert!(rx.try_recv().is_err(), "a replay is not sent twice");
    // Not a pilot of this race.
    e.say("922", "!turbo", T0 + 15_000).await;
    assert!(rx.try_recv().is_err());
    // Quarantined pilots cannot use it.
    let u = e.user("921").await;
    let mut c = e.pool.acquire().await.unwrap();
    set_quarantine(
        &mut c,
        u,
        true,
        "q",
        "test quarantine",
        "owner",
        T0 + 15_000,
    )
    .await
    .unwrap();
    drop(c);
    e.say("921", "!turbo", T0 + 16_000).await;
    assert!(rx.try_recv().is_err());
    // One receipt per `!turbo` message: only the running pilot's is applied.
    let turbo: Vec<_> = e
        .receipts()
        .await
        .into_iter()
        .skip(1)
        .map(|r| r.1)
        .collect();
    assert_eq!(turbo, ["ignored", "applied", "ignored", "ignored"]);
}

async fn open_quiz(e: &Env) -> String {
    use suit_games::{
        RewardKind,
        quiz::{self, Config},
    };
    let mut c = e.pool.acquire().await.unwrap();
    suit_economy::ensure_rules(&mut c, T0 - 120000)
        .await
        .unwrap();
    let cfg = Config {
        fee: 10,
        fee_kind: RewardKind::Qc,
        prizes: [50, 0, 0],
        prize_kind: RewardKind::Qc,
        lobby_seconds: 15,
        question_seconds: 20,
        safety_seconds: 0,
        reveal_seconds: 5,
        rounds: 2,
        shields: false,
        acknowledge_advantage: false,
    };
    quiz::open(
        &mut c,
        cfg,
        include_str!("../../../tests/fixtures/suit-quiz-bank.json"),
        e.gate.current().quiz_observation().unwrap(),
        T0,
    )
    .await
    .unwrap()
    .id
}

#[tokio::test]
async fn quiz_receipts_deduplicate_fees_and_answers_across_questions() {
    use suit_games::quiz;
    let mut e = env(DataEnvironment::Demo).await;
    let id = open_quiz(&e).await;
    let mut c = e.pool.acquire().await.unwrap();
    for name in ["101", "102", "103"] {
        let user = e.follower(name, 100).await;
        let m = e.msg(name, "!unirse", T0 + 1000);
        assert!(e.router.handle(&e.pool, &m).await.unwrap().is_some());
        assert!(e.router.handle(&e.pool, &m).await.unwrap().is_none());
        assert_eq!(e.wallet(user).await.0, 90);
    }
    quiz::step(&mut c, Some(&id), T0 + 15000).await.unwrap();
    let mut m = e.msg("101", "!b", T0 + 15100);
    e.router.handle(&e.pool, &m).await.unwrap();
    e.say("101", "!D", T0 + 15200).await;
    e.say("102", "!b", T0 + 15200).await;
    e.say("103", "!B", T0 + 15300).await;
    // Without `!` a letter is plain chat: no receipt, no answer.
    assert!(e.say("103", "C", T0 + 15350).await.is_none());
    assert!(e.say("102", " a ", T0 + 15360).await.is_none());
    quiz::step(&mut c, Some(&id), T0 + 35000).await.unwrap();
    quiz::step(&mut c, Some(&id), T0 + 40000).await.unwrap();
    m.sent_at = T0 + 41000;
    m.received_at = m.sent_at + 10;
    e.router.handle(&e.pool, &m).await.unwrap();
    e.say("101", "!A", T0 + 42000).await;
    let types: Vec<String> =
        sqlx::query_scalar("SELECT event_type FROM twitch_event_receipts ORDER BY rowid")
            .fetch_all(&mut *c)
            .await
            .unwrap();
    assert_eq!(types.iter().filter(|s| *s == "chat.quiz.join").count(), 3);
    assert_eq!(types.iter().filter(|s| *s == "chat.quiz.answer").count(), 5);
    let receipts = e.receipts().await;
    assert_eq!(receipts.iter().filter(|(_, v)| v == "applied").count(), 7);
    assert_eq!(receipts[4].1, "ignored");
}

#[tokio::test]
async fn quiz_english_alias_does_not_spend_on_a_race() {
    let mut e = env(DataEnvironment::Demo).await;
    open_race(&e, 25).await;
    let user = e.follower("765", 100).await;
    assert!(e.say("765", "!join", T0 + 500).await.is_none());
    assert_eq!(e.wallet(user).await.0, 100);
}

#[tokio::test]
async fn quiz_ignores_replayed_answer_after_quarantine_is_lifted() {
    let mut e = env(DataEnvironment::Demo).await;
    let id = open_quiz(&e).await;
    for name in ["201", "202", "203"] {
        e.follower(name, 100).await;
        e.say(name, "!join", T0 + 500).await.unwrap();
    }
    let mut c = e.pool.acquire().await.unwrap();
    suit_games::quiz::step(&mut c, Some(&id), T0 + 15000)
        .await
        .unwrap();
    let user = e.user("201").await;
    set_quarantine(
        &mut c,
        user,
        true,
        "quiz-on",
        "test quarantine",
        "owner",
        T0 + 15100,
    )
    .await
    .unwrap();
    let mut m = e.msg("201", "!A", T0 + 15200);
    let response = e.router.handle(&e.pool, &m).await.unwrap().unwrap();
    assert!(matches!(response.delivery, Delivery::Whisper { .. }));
    set_quarantine(
        &mut c,
        user,
        false,
        "quiz-off",
        "test release",
        "owner",
        T0 + 16000,
    )
    .await
    .unwrap();
    m.received_at = T0 + 16100;
    assert!(e.router.handle(&e.pool, &m).await.unwrap().is_none());
    e.say("201", "!B", T0 + 16300).await;
    e.say("999", "!A", T0 + 16400).await;
    let events = e.receipts().await;
    assert_eq!(events.len(), 5);
    assert_eq!(
        events[3],
        (format!("chat:{}", m.message_id), "ignored".into())
    );
    assert_eq!(events[4].1, "applied");
}

#[tokio::test]
async fn quiz_never_charges_a_lobby_left_over_from_the_previous_observation() {
    let mut e = env(DataEnvironment::Demo).await;
    open_quiz(&e).await;
    let user = e.follower("301", 100).await;
    e.gate.close();
    e.gate.open(T0 + 1000);
    assert!(e.say("301", "!unirse", T0 + 1500).await.is_none());
    assert_eq!(e.wallet(user).await.0, 100);
    assert_eq!(e.receipts().await[0].1, "ignored");
    let fees: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quantum_transactions WHERE source='minigame_fee'")
            .fetch_one(&e.pool)
            .await
            .unwrap();
    assert_eq!(fees, 0);
}

#[tokio::test]
async fn quiz_quarantine_join_notice_is_rate_limited() {
    let mut e = env(DataEnvironment::Demo).await;
    open_quiz(&e).await;
    let user = e.follower("401", 100).await;
    let mut c = e.pool.acquire().await.unwrap();
    set_quarantine(
        &mut c,
        user,
        true,
        "quiz-join",
        "test quarantine",
        "owner",
        T0 + 50,
    )
    .await
    .unwrap();
    let reply = e.say("401", "!unirse", T0 + 1000).await.unwrap();
    assert!(matches!(reply.delivery, Delivery::Whisper { .. }));
    assert!(e.say("401", "!unirse", T0 + 2000).await.is_none());
    assert_eq!(e.wallet(user).await.0, 100);
}

/// SQP-047b: `!unirse` joins an open Mining lobby (with its fee), `!1`…`!6`
/// picks, and a bare digit is plain chat.
#[tokio::test]
async fn mining_joins_with_unirse_and_picks_with_bang_digits() {
    use suit_games::RewardKind;
    use suit_games::mining::{self, Config, Reward};
    let mut e = env(DataEnvironment::Demo).await;
    let u = e.follower("71", 500).await;
    let mut c = e.pool.acquire().await.unwrap();
    let cfg = Config {
        entry_fee_qc: 100,
        prize: Reward {
            kind: RewardKind::Qc,
            amount: 1_000,
        },
        consolation: Reward {
            kind: RewardKind::Qc,
            amount: 0,
        },
        penalty_qc: 50,
        lobby_seconds: 60,
        round_seconds: 45,
    };
    let observation = e.gate.current().quiz_observation().unwrap();
    let game = mining::open(&mut c, cfg, observation, T0).await.unwrap();
    drop(c);

    let joined = e.text("71", "!unirse", T0 + 1_000).await.unwrap();
    assert!(
        joined.contains("Minería Loca") && joined.contains("100 QC"),
        "{joined}"
    );
    assert_eq!(e.wallet(u).await.0, 400);
    assert_eq!(
        e.text("71", "!unirse", T0 + 2_000).await,
        None,
        "joined once"
    );
    assert_eq!(e.wallet(u).await.0, 400);

    let mut c = e.pool.acquire().await.unwrap();
    mining::step(&mut c, Some(&game.id), T0 + 60_000)
        .await
        .unwrap();
    drop(c);
    let before = e.receipts().await.len();
    assert_eq!(e.text("71", "3", T0 + 61_000).await, None);
    assert_eq!(
        e.receipts().await.len(),
        before,
        "a bare digit is plain chat"
    );
    assert_eq!(
        e.text("71", "!3", T0 + 62_000).await,
        None,
        "picks are silent"
    );
    assert_eq!(e.text("71", "!4", T0 + 63_000).await, None);
    let picks: Vec<String> = sqlx::query_scalar(
        "SELECT outcome FROM twitch_event_receipts WHERE event_type = 'chat.mining.pick' ORDER BY rowid",
    )
    .fetch_all(&e.pool)
    .await
    .unwrap();
    assert_eq!(picks, ["applied", "ignored"], "the first pick counts");
    let mut c = e.pool.acquire().await.unwrap();
    let v = mining::info(&mut c, T0 + 63_000).await.unwrap().unwrap();
    assert_eq!(v.phase, mining::Phase::Running);
}

#[tokio::test]
async fn datahack_deduplicates_both_entry_and_guesses() {
    use suit_games::{
        RewardKind,
        datahack::{self as dh, Config, End, Rules, Source},
    };
    let mut e = env(DataEnvironment::Demo).await;
    let u = e.follower("71", 500).await;
    let mut c = e.pool.acquire().await.unwrap();
    let cfg = Config {
        rules: Rules {
            entry_cost_qc: 50,
            prize_kind: RewardKind::Qc,
            prize_amount: 800,
        },
        lobby_seconds: 15,
        safety_seconds: 3,
        category: String::new(),
    };
    let obs = e.gate.current().quiz_observation().unwrap();
    let v = dh::open(&mut c, cfg, Source::Manual("orbita".into()), obs, T0)
        .await
        .unwrap();
    drop(c);
    let join = e.msg("71", "!unirse", T0 + 1000);
    let text = e.router.handle(&e.pool, &join).await.unwrap().unwrap().text;
    assert!(text.contains("DataHack") && text.contains("50 QC"));
    assert!(e.router.handle(&e.pool, &join).await.unwrap().is_none());
    assert_eq!(e.text("71", "!unirse", T0 + 2000).await, None);
    assert_eq!(e.wallet(u).await.0, 450);
    let tick = |at| {
        dh::guarded_step(
            &e.pool,
            Some((&v.id, obs.generation)),
            || Some(obs.generation),
            move || at,
        )
    };
    tick(T0 + 15_000).await.unwrap();
    let before = e.receipts().await.len();
    assert_eq!(e.text("71", "hack orbita", T0 + 20_000).await, None);
    assert_eq!(e.receipts().await.len(), before);
    assert_eq!(e.text("71", "!letra Z", T0 + 106_000).await, None);
    let miss = e.msg("71", "!hack luna", T0 + 107_000);
    for _ in 0..2 {
        assert!(e.router.handle(&e.pool, &miss).await.unwrap().is_none());
    }
    assert_eq!(e.text("71", "!hack órbita", T0 + 108_000).await, None);
    assert_eq!(e.receipts().await.len(), before + 3);
    let end = dh::guarded_step(
        &e.pool,
        Some((&v.id, obs.generation)),
        || Some(obs.generation),
        || T0 + 109_000,
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(end.end, Some(End::Solved));
    assert_eq!(e.wallet(u).await.0, 1250);
}

/// SQP-049: `!registrar N` enters Tickets of a monthly giveaway, only
/// while live; a public giveaway takes one free entry from anyone.
#[tokio::test]
async fn registrar_enters_giveaways_only_while_live() {
    use suit_giveaway::store::{self, NewGiveaway};
    let mut e = env(DataEnvironment::Demo).await;
    let u = e.follower("81", 6_000).await;
    assert!(e.text("81", "!canjear 5", T0).await.is_some());
    assert_eq!(e.wallet(u).await, (1_000, 5));

    assert_eq!(
        e.text("81", "!registrar 2", T0 + 100).await.as_deref(),
        Some("@pilot81 ahora mismo no hay ningún sorteo abierto.")
    );
    let mut c = e.pool.acquire().await.unwrap();
    let monthly = NewGiveaway {
        name: "Diciembre".into(),
        is_public: false,
        prize_label: "Teclado".into(),
        closes_at: T0 + 86_400_000,
    };
    let g = store::open(&mut c, &monthly, "streamer", T0 + 200)
        .await
        .unwrap();
    drop(c);

    let r = e.text("81", "!registrar 2", T0 + 1_000).await.unwrap();
    assert_eq!(
        r,
        "@pilot81 has metido 2 Tickets en el sorteo. Llevas 2 en total."
    );
    let r = e.text("81", "!participar", T0 + 2_000).await.unwrap();
    assert!(r.contains("1 Ticket ") && r.contains("Llevas 3"), "{r}");
    let r = e.text("81", "!registrar 9", T0 + 3_000).await.unwrap();
    assert!(r.contains("pides 9 y tienes 2"), "{r}");
    assert!(
        e.text("81", "!registrar dos", T0 + 3_500)
            .await
            .unwrap()
            .contains("entre 1 y")
    );
    assert_eq!(e.wallet(u).await.1, 2);

    // Offline: refused, recorded, nothing spent, and the giveaway goes on.
    e.gate.close();
    let r = e.text("81", "!registrar 1", T0 + 4_000).await.unwrap();
    assert_eq!(r, "@pilot81 !registrar solo funciona durante el directo.");
    assert_eq!(e.wallet(u).await.1, 2);
    let mut c = e.pool.acquire().await.unwrap();
    assert_eq!(
        store::get(&mut c, &g.id).await.unwrap().state,
        store::State::Open
    );
    store::cancel(&mut c, &g.id, "prueba", "streamer", T0 + 5_000)
        .await
        .unwrap();
    drop(c);
    assert_eq!(e.wallet(u).await.1, 5, "cancel refunds");

    // Public: a non-follower enters once, free.
    e.gate.open(T0 + 5_500);
    let mut c = e.pool.acquire().await.unwrap();
    let public = NewGiveaway {
        is_public: true,
        ..monthly
    };
    store::open(&mut c, &public, "streamer", T0 + 6_000)
        .await
        .unwrap();
    drop(c);
    let r = e.text("82", "!registrar", T0 + 7_000).await.unwrap();
    assert_eq!(r, "@pilot82 ¡ya estás en el sorteo!");
    let r = e.text("82", "!registrar", T0 + 8_000).await.unwrap();
    assert!(r.contains("ya estabas"), "{r}");
    let r = e.text("81", "!registrar 3", T0 + 9_000).await.unwrap();
    assert!(r.contains("sin número"), "{r}");
    assert_eq!(e.wallet(u).await.1, 5);
    let kinds: Vec<String> = sqlx::query_scalar(
        "SELECT outcome FROM twitch_event_receipts WHERE event_type = 'chat.giveaway.register' ORDER BY rowid",
    )
    .fetch_all(&e.pool)
    .await
    .unwrap();
    assert_eq!(kinds.iter().filter(|k| *k == "applied").count(), 3);
}

#[tokio::test]
async fn race_join_tolerates_small_clock_skew_and_rejects_excessive_future_timestamp() {
    let mut e = env(DataEnvironment::Demo).await;
    open_race(&e, 100).await;
    let pilot_ok = e.follower("901", 500).await;
    let pilot_bad = e.follower("902", 500).await;

    // 500 ms ahead of local clock (common Windows NTP lag vs Twitch IRC): accepted.
    let mut m_ok = e.msg("901", "!unirse", T0 + 1_500);
    m_ok.received_at = T0 + 1_000;
    let reply = e.router.handle(&e.pool, &m_ok).await.unwrap();
    assert!(reply.is_some(), "small clock skew must not drop !unirse");
    assert_eq!(e.wallet(pilot_ok).await.0, 400);

    // Beyond MAX_CLOCK_SKEW (10 s): still rejected safely.
    let mut m_bad = e.msg("902", "!unirse", T0 + 20_000);
    m_bad.received_at = T0 + 1_000;
    let reply = e.router.handle(&e.pool, &m_bad).await.unwrap();
    assert!(
        reply.is_none(),
        "excessive future timestamp must be ignored"
    );
    assert_eq!(e.wallet(pilot_bad).await.0, 500);

    let outcomes: Vec<String> = sqlx::query_scalar(
        "SELECT outcome FROM twitch_event_receipts WHERE event_type = 'chat.race.join' ORDER BY rowid",
    )
    .fetch_all(&e.pool)
    .await
    .unwrap();
    assert_eq!(outcomes, vec!["applied", "ignored"]);
}

#[tokio::test]
async fn broadcaster_can_join_minigames_without_following_own_channel() {
    let mut e = env(DataEnvironment::Demo).await;
    // Bind the profile's broadcaster id (same format as suit-twitch membership).
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) \
         VALUES ('suit_twitch_broadcaster', json_quote('broadcaster-1'), ?)",
    )
    .bind(T0)
    .execute(&e.pool)
    .await
    .unwrap();

    // Seed broadcaster with is_follower = 0 and 500 QC (admin grant in Bank).
    e.say("broadcaster-1", "!cartera", T0 - 50_000).await;
    let b_uid = e.user("broadcaster-1").await;
    let mut c = e.pool.acquire().await.unwrap();
    let op = Op {
        event_id: "seed-broadcaster",
        actor: "owner",
        source: "admin_adjustment",
        reason: Some("PRUEBA"),
        at: T0 - 40_000,
    };
    credit_qc(&mut c, b_uid, 500, op).await.unwrap();
    drop(c);

    // Broadcaster joins a paid Race (!unirse) despite is_follower = 0.
    open_race(&e, 100).await;
    let reply = e.text("broadcaster-1", "!unirse", T0 + 1_000).await;
    assert!(
        reply.as_deref().is_some_and(|r| r.contains("100 QC")),
        "broadcaster must be accepted into Race: {reply:?}"
    );
    assert_eq!(e.wallet(b_uid).await.0, 400);

    // Meanwhile, an ordinary non-follower is still refused with NotFollower.
    let guest_reply = e.text("guest-999", "!unirse", T0 + 2_000).await;
    assert!(
        guest_reply
            .as_deref()
            .is_some_and(|r| r.contains("seguidor")),
        "ordinary non-follower must still require follow: {guest_reply:?}"
    );
}
