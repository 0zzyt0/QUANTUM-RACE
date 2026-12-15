//! SQP-004b: live chat through `ChatService` with a fake chat sender and
//! fake whispers, against a real database.

use sqlx::SqlitePool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use suit_commands::{
    ChatSender, ChatService, ChatStatus, LiveGate, Router, WhisperResult, Whisperer,
};
use suit_core::{DataEnvironment, Error, ErrorCode, Result};
use suit_db::{OpenOptions, open_database};
use suit_economy::{Op, balances, credit_qc, set_quarantine};
use suit_twitch::irc::{ChatLine, DisconnectReason, IrcEvent};
use tokio::sync::{mpsc, watch};

type Sent = Arc<Mutex<Vec<(String, Option<String>)>>>;

#[derive(Clone, Default)]
struct FakeChat {
    sent: Sent,
    down: Arc<Mutex<bool>>,
}

impl ChatSender for FakeChat {
    async fn say(&self, text: &str, reply_to: Option<&str>) -> Result<()> {
        if *self.down.lock().unwrap() {
            return Err(Error::new(ErrorCode::InvalidStateTransition, "down"));
        }
        self.sent
            .lock()
            .unwrap()
            .push((text.to_owned(), reply_to.map(str::to_owned)));
        Ok(())
    }
}

#[derive(Clone)]
struct FakeWhispers {
    result: Arc<Mutex<WhisperResult>>,
    calls: Arc<Mutex<Vec<String>>>,
}

impl Whisperer for FakeWhispers {
    async fn whisper(&self, to: &str, _text: &str) -> WhisperResult {
        self.calls.lock().unwrap().push(to.to_owned());
        *self.result.lock().unwrap()
    }
}

struct Live {
    _dir: tempfile::TempDir,
    pool: SqlitePool,
    chat: FakeChat,
    whispers: FakeWhispers,
    events: mpsc::Sender<IrcEvent>,
    status: watch::Receiver<ChatStatus>,
    _stop: watch::Sender<bool>,
    /// The stream's live observations; tests start inside one.
    on_air: LiveGate,
    seq: u32,
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

async fn live() -> Live {
    let dir = tempfile::tempdir().unwrap();
    let db = open_database(OpenOptions::new(
        dir.path().join("suit.sqlite"),
        DataEnvironment::Demo,
    ))
    .await
    .unwrap();
    let chat = FakeChat::default();
    let whispers = FakeWhispers {
        result: Arc::new(Mutex::new(WhisperResult::Delivered)),
        calls: Arc::default(),
    };
    let service = ChatService::new(
        db.pool.clone(),
        Router::default(),
        chat.clone(),
        whispers.clone(),
    );
    let on_air = LiveGate::new();
    on_air.open(now() - 60_000);
    let service = service.with_live(on_air.subscribe());
    let status = service.status();
    let (events, rx) = mpsc::channel(64);
    let (stop, stop_rx) = watch::channel(false);
    tokio::spawn(service.run(rx, stop_rx));
    Live {
        _dir: dir,
        pool: db.pool,
        chat,
        whispers,
        events,
        status,
        _stop: stop,
        on_air,
        seq: 0,
    }
}

impl Live {
    async fn connect(&self) {
        self.events
            .send(IrcEvent::Connected {
                login: "bot".into(),
            })
            .await
            .unwrap();
    }

    /// A viewer row as the router creates it, made a follower with `qc`.
    async fn follower(&self, twitch_id: &str, qc: i64) -> i64 {
        let id: i64 = sqlx::query_scalar(
            "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
             VALUES (?, ?, ?, 1, ?, ?) RETURNING id",
        )
        .bind(twitch_id)
        .bind(format!("pilot{twitch_id}"))
        .bind(format!("Pilot{twitch_id}"))
        .bind(now() - 60_000)
        .bind(now() - 60_000)
        .fetch_one(&self.pool)
        .await
        .unwrap();
        if qc > 0 {
            let mut c = self.pool.acquire().await.unwrap();
            let op = Op {
                event_id: &format!("seed-{twitch_id}"),
                actor: "test",
                source: "presence",
                reason: None,
                at: now() - 60_000,
            };
            credit_qc(&mut c, id, qc, op).await.unwrap();
        }
        id
    }

    async fn line(&mut self, twitch_id: &str, text: &str) -> ChatLine {
        self.seq += 1;
        let line = ChatLine {
            message_id: format!("msg-{}", self.seq),
            channel: "streamer".into(),
            user_id: twitch_id.into(),
            login: format!("pilot{twitch_id}"),
            display_name: format!("Pilot{twitch_id}"),
            text: text.into(),
            sent_at: Some(now()),
        };
        self.events
            .send(IrcEvent::Chat(line.clone()))
            .await
            .unwrap();
        line
    }

    fn sent(&self) -> Vec<(String, Option<String>)> {
        self.chat.sent.lock().unwrap().clone()
    }

    async fn wait_sent(&self, n: usize) -> Vec<(String, Option<String>)> {
        for _ in 0..100 {
            if self.sent().len() >= n {
                return self.sent();
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("expected {n} messages, got {:?}", self.sent());
    }

    /// Lets the service run a few drain ticks.
    async fn settle(&self) {
        tokio::time::sleep(Duration::from_millis(700)).await;
    }
}

#[tokio::test]
async fn canjear_in_live_chat_spends_once_and_replies_in_thread() {
    let mut l = live().await;
    let id = l.follower("1001", 3_000).await;
    l.connect().await;
    let line = l.line("1001", "!canjear 2").await;
    let sent = l.wait_sent(1).await;
    assert_eq!(sent[0].1.as_deref(), Some(line.message_id.as_str()));
    assert!(sent[0].0.starts_with("@pilot1001"), "{}", sent[0].0);

    // Twitch delivers the same message again: no second spend, no second reply.
    l.events.send(IrcEvent::Chat(line)).await.unwrap();
    l.settle().await;
    assert_eq!(l.sent().len(), 1);
    let mut c = l.pool.acquire().await.unwrap();
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!((w.qc, w.tickets), (1_000, 2));
}

/// Owner decision, 2026-12-14: redemptions only while the stream is live.
#[tokio::test]
async fn canjear_is_refused_while_offline_and_works_once_live() {
    let mut l = live().await;
    let id = l.follower("1101", 3_000).await;
    l.connect().await;
    l.on_air.close();
    let line = l.line("1101", "!canjear 1").await;
    let sent = l.wait_sent(1).await;
    assert_eq!(sent[0].1.as_deref(), Some(line.message_id.as_str()));
    assert!(sent[0].0.contains("durante el directo"), "{}", sent[0].0);
    let mut c = l.pool.acquire().await.unwrap();
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!((w.qc, w.tickets), (3_000, 0), "nothing spent offline");
    let outcome: String =
        sqlx::query_scalar("SELECT outcome FROM twitch_event_receipts WHERE message_id = ?")
            .bind(format!("chat:{}", line.message_id))
            .fetch_one(&mut *c)
            .await
            .unwrap();
    assert_eq!(outcome, "ignored");

    l.on_air.open(now());
    l.line("1101", "!canjear 1").await;
    l.wait_sent(2).await;
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!((w.qc, w.tickets), (2_000, 1));
}

/// ChatGPT's #97 reproductions through the live service, with every pooled
/// connection held so the commands wait on SQLite:
/// 1. queued while offline, the stream goes live, then the pool frees up;
/// 2. sent while live, the stream ends, then the pool frees up.
/// Neither spends.
#[tokio::test]
async fn canjear_never_spends_across_a_stream_boundary_while_blocked() {
    for went_live in [true, false] {
        let mut l = live().await;
        let id = l.follower("1201", 3_000).await;
        l.connect().await;
        if went_live {
            l.on_air.close();
        }
        let mut held = Vec::new();
        for _ in 0..4 {
            held.push(l.pool.acquire().await.unwrap());
        }
        l.line("1201", "!cartera").await;
        l.line("1201", "!canjear 1").await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        if went_live {
            l.on_air.open(now());
        } else {
            l.on_air.close();
        }
        drop(held);
        let sent = l.wait_sent(2).await;
        assert!(sent[1].0.contains("durante el directo"), "{sent:?}");
        let mut c = l.pool.acquire().await.unwrap();
        let w = balances(&mut c, id).await.unwrap();
        assert_eq!((w.qc, w.tickets), (3_000, 0), "went_live={went_live}");
    }
}

#[tokio::test]
async fn quarantine_notice_is_whispered_with_a_chat_fallback_only_on_failure() {
    let mut l = live().await;
    l.connect().await;
    let mut c = l.pool.acquire().await.unwrap();
    for (twitch_id, result) in [
        ("2001", WhisperResult::Delivered),
        ("2002", WhisperResult::Failed),
        ("2003", WhisperResult::Uncertain),
    ] {
        let id = l.follower(twitch_id, 5_000).await;
        let event = format!("q-{twitch_id}");
        set_quarantine(&mut c, id, true, &event, "abuse test", "owner", now())
            .await
            .unwrap();
        *l.whispers.result.lock().unwrap() = result;
        let line = l.line(twitch_id, "!canjear 1").await;
        l.settle().await;
        let sent = l.sent();
        if result == WhisperResult::Failed {
            assert_eq!(sent.len(), 1, "fallback to chat");
            assert_eq!(sent[0].1.as_deref(), Some(line.message_id.as_str()));
            assert!(sent[0].0.contains("cuarentena"));
        } else {
            assert!(sent.is_empty(), "{result:?}: no chat message");
        }
        l.chat.sent.lock().unwrap().clear();
        let w = balances(&mut c, id).await.unwrap();
        assert_eq!((w.qc, w.tickets), (5_000, 0), "quarantine blocks spending");
    }
    assert_eq!(*l.whispers.calls.lock().unwrap(), ["2001", "2002", "2003"]);
}

#[tokio::test]
async fn replies_wait_for_the_connection_and_respect_a_rate_limit_notice() {
    let mut l = live().await;
    l.follower("3001", 0).await;
    *l.chat.down.lock().unwrap() = true;
    l.line("3001", "!cartera").await;
    l.settle().await;
    assert!(l.sent().is_empty(), "not connected yet");

    l.connect().await;
    l.settle().await;
    assert!(l.sent().is_empty(), "the socket refused the send");
    *l.chat.down.lock().unwrap() = false;
    let sent = l.wait_sent(1).await;
    assert!(sent[0].0.contains("QC"), "{}", sent[0].0);

    l.events
        .send(IrcEvent::Notice {
            msg_id: "msg_ratelimit".into(),
        })
        .await
        .unwrap();
    l.follower("3002", 0).await;
    l.line("3002", "!cartera").await;
    l.settle().await;
    assert_eq!(
        l.sent().len(),
        1,
        "held back for one window after msg_ratelimit"
    );
}

#[tokio::test]
async fn status_follows_the_connection() {
    let mut l = live().await;
    l.connect().await;
    l.status
        .wait_for(|s| s.connected_as.as_deref() == Some("bot"))
        .await
        .unwrap();
    l.events
        .send(IrcEvent::Disconnected {
            reason: DisconnectReason::AuthRejected,
            retry_in: Duration::from_secs(30),
        })
        .await
        .unwrap();
    let s = l
        .status
        .wait_for(|s| s.connected_as.is_none())
        .await
        .unwrap()
        .clone();
    assert_eq!(s.last_disconnect, Some(DisconnectReason::AuthRejected));
}

mod helix_whisperer {
    use super::*;
    use suit_commands::{HelixWhisperer, WhisperTransport};
    use suit_twitch::helix::WhisperOutcome;

    #[derive(Clone)]
    struct Transport {
        outcome: WhisperOutcome,
        calls: Arc<Mutex<u32>>,
    }

    impl WhisperTransport for Transport {
        async fn send_whisper(&self, _to: &str, _text: &str) -> Result<WhisperOutcome> {
            *self.calls.lock().unwrap() += 1;
            // Long enough for a second notice to arrive meanwhile.
            tokio::time::sleep(Duration::from_millis(100)).await;
            Ok(self.outcome)
        }
    }

    fn whisperer(outcome: WhisperOutcome) -> (Arc<HelixWhisperer<Transport>>, Arc<Mutex<u32>>) {
        let calls = Arc::new(Mutex::new(0));
        let t = Transport {
            outcome,
            calls: calls.clone(),
        };
        (Arc::new(HelixWhisperer::new(t)), calls)
    }

    #[tokio::test]
    async fn after_a_401_overlapping_notices_make_one_call() {
        let (w, calls) = whisperer(WhisperOutcome::Unauthorized);
        let (a, b) = tokio::join!(w.whisper("1", "x"), w.whisper("2", "y"));
        assert_eq!((a, b), (WhisperResult::Failed, WhisperResult::Failed));
        assert_eq!(
            *calls.lock().unwrap(),
            1,
            "the second waited and saw the pause"
        );
        assert_eq!(w.whisper("3", "z").await, WhisperResult::Failed);
        assert_eq!(*calls.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn outcomes_map_to_delivery_results() {
        for (outcome, expected) in [
            (WhisperOutcome::Accepted, WhisperResult::Delivered),
            (WhisperOutcome::Unknown, WhisperResult::Uncertain),
            (WhisperOutcome::Rejected, WhisperResult::Failed),
            (
                WhisperOutcome::RateLimited {
                    retry_after: Duration::from_secs(1),
                },
                WhisperResult::Failed,
            ),
        ] {
            let (w, calls) = whisperer(outcome);
            assert_eq!(w.whisper("1", "x").await, expected, "{outcome:?}");
            assert_eq!(
                w.whisper("1", "x").await,
                expected,
                "no pause for {outcome:?}"
            );
            assert_eq!(*calls.lock().unwrap(), 2);
        }
    }
}
