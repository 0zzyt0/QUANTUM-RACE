//! Live chat (SQP-004b): IRC events in, [`Router`] decisions, replies out
//! through the [`OutboundQueue`], quarantine notices by whisper with a chat
//! fallback (owner decision, 2026-12-14).
//!
//! The service is generic over how it sends, so it is tested without Twitch.
//! In the app, [`IrcClient`] sends chat and [`HelixWhisperer`] sends whispers.

use crate::limits::{Delivery, OutboundQueue, Priority};
use crate::router::{ChatMessage, Router};
use sqlx::SqlitePool;
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use suit_core::{ErrorCode, Millis, Result};
use suit_twitch::auth::TokenSource;
use suit_twitch::helix::{Helix, WhisperOutcome};
use suit_twitch::irc::{DisconnectReason, IrcClient, IrcEvent};
use tokio::sync::{mpsc, watch};
use tokio::time::Instant;

/// A reply not sent within this time is dropped: it would no longer make sense.
pub const REPLY_TTL: Millis = 30_000;
/// After Twitch refuses the bot's whisper permission, use chat for this long.
pub const WHISPER_PAUSE: Duration = Duration::from_secs(10 * 60);
const DRAIN_EVERY: Duration = Duration::from_millis(250);

/// Sends one chat message. Implemented by [`IrcClient`].
pub trait ChatSender: Send + Sync + 'static {
    fn say(&self, text: &str, reply_to: Option<&str>) -> impl Future<Output = Result<()>> + Send;
}

impl ChatSender for IrcClient {
    async fn say(&self, text: &str, reply_to: Option<&str>) -> Result<()> {
        IrcClient::say(self, text, reply_to).await
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhisperResult {
    Delivered,
    /// Not delivered: send the chat fallback.
    Failed,
    /// Maybe delivered: do nothing more, so the viewer is never told twice.
    Uncertain,
}

/// Sends one whisper. Implemented by [`HelixWhisperer`] and [`NoWhispers`].
pub trait Whisperer: Send + Sync + 'static {
    fn whisper(&self, to_user_id: &str, text: &str) -> impl Future<Output = WhisperResult> + Send;
}

/// No whisper transport (e.g. no Twitch client id yet): every notice goes to chat.
pub struct NoWhispers;

impl Whisperer for NoWhispers {
    async fn whisper(&self, _: &str, _: &str) -> WhisperResult {
        WhisperResult::Failed
    }
}

/// Whispers through Helix. After a 401 (e.g. no verified phone on the bot
/// account) it stops trying for [`WHISPER_PAUSE`] instead of revalidating the
/// token on every notice.
pub struct HelixWhisperer<T> {
    helix: Helix<T>,
    paused_until: Mutex<Option<Instant>>,
}

impl<T> HelixWhisperer<T> {
    pub fn new(helix: Helix<T>) -> Self {
        Self {
            helix,
            paused_until: Mutex::new(None),
        }
    }
}

impl<T: TokenSource + 'static> Whisperer for HelixWhisperer<T> {
    async fn whisper(&self, to_user_id: &str, text: &str) -> WhisperResult {
        let paused = self
            .paused_until
            .lock()
            .map(|p| p.is_some_and(|until| Instant::now() < until))
            .unwrap_or(true);
        if paused {
            return WhisperResult::Failed;
        }
        match self.helix.send_whisper(to_user_id, text).await {
            Ok(WhisperOutcome::Accepted) => WhisperResult::Delivered,
            Ok(WhisperOutcome::Unknown) => WhisperResult::Uncertain,
            Ok(WhisperOutcome::Unauthorized) => {
                if let Ok(mut p) = self.paused_until.lock() {
                    *p = Some(Instant::now() + WHISPER_PAUSE);
                }
                WhisperResult::Failed
            }
            Ok(WhisperOutcome::Rejected | WhisperOutcome::RateLimited { .. }) | Err(_) => {
                WhisperResult::Failed
            }
        }
    }
}

/// What the UI can show about the chat connection.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChatStatus {
    /// The bot's login while connected.
    pub connected_as: Option<String>,
    pub last_disconnect: Option<DisconnectReason>,
    /// Chat messages the router could not process (storage errors).
    pub failed_messages: u64,
    /// Replies dropped because they expired or the queue was full.
    pub dropped_replies: u64,
}

fn now_ms() -> Millis {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as Millis)
        .unwrap_or(0)
}

pub struct ChatService<S, W> {
    pool: SqlitePool,
    router: Router,
    queue: OutboundQueue,
    sender: S,
    whisperer: Arc<W>,
    status: watch::Sender<ChatStatus>,
}

impl<S: ChatSender, W: Whisperer> ChatService<S, W> {
    pub fn new(pool: SqlitePool, router: Router, sender: S, whisperer: W) -> Self {
        Self {
            pool,
            router,
            queue: OutboundQueue::default(),
            sender,
            whisperer: Arc::new(whisperer),
            status: watch::Sender::new(ChatStatus::default()),
        }
    }

    pub fn status(&self) -> watch::Receiver<ChatStatus> {
        self.status.subscribe()
    }

    /// Runs until `events` closes or `stop` changes to `true`.
    pub async fn run(
        mut self,
        mut events: mpsc::Receiver<IrcEvent>,
        mut stop: watch::Receiver<bool>,
    ) {
        let (fallback_tx, mut fallbacks) = mpsc::channel::<(String, Option<String>)>(64);
        let mut tick = tokio::time::interval(DRAIN_EVERY);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                ev = events.recv() => match ev {
                    None => break,
                    Some(ev) => self.on_event(ev, &fallback_tx).await,
                },
                Some((text, reply_to)) = fallbacks.recv() => {
                    self.queue.push(text, Delivery::Chat { reply_to }, Priority::Reply, now_ms(), REPLY_TTL);
                }
                _ = tick.tick() => self.drain().await,
                changed = stop.changed() => {
                    if changed.is_err() || *stop.borrow() {
                        break;
                    }
                }
            }
        }
    }

    async fn on_event(&mut self, ev: IrcEvent, fallback: &mpsc::Sender<(String, Option<String>)>) {
        match ev {
            IrcEvent::Connected { login } => self.status.send_modify(|s| {
                s.connected_as = Some(login);
            }),
            IrcEvent::Disconnected { reason, .. } => self.status.send_modify(|s| {
                s.connected_as = None;
                s.last_disconnect = Some(reason);
            }),
            IrcEvent::Notice { msg_id } => {
                if msg_id == "msg_ratelimit" {
                    self.queue.back_off(now_ms());
                }
            }
            IrcEvent::Chat(line) => {
                let msg = ChatMessage {
                    message_id: line.message_id,
                    twitch_user_id: line.user_id,
                    login: line.login,
                    display_name: line.display_name,
                    text: line.text,
                    // Without Twitch's timestamp the router ignores the command.
                    sent_at: line.sent_at.unwrap_or(-1),
                    received_at: now_ms(),
                };
                match self.router.handle(&self.pool, &msg).await {
                    Ok(Some(resp)) => self.dispatch(resp.text, resp.delivery, fallback),
                    Ok(None) => {}
                    Err(_) => self.status.send_modify(|s| s.failed_messages += 1),
                }
            }
        }
    }

    fn dispatch(
        &mut self,
        text: String,
        delivery: Delivery,
        fallback: &mpsc::Sender<(String, Option<String>)>,
    ) {
        match delivery {
            Delivery::Chat { .. } => {
                self.queue
                    .push(text, delivery, Priority::Reply, now_ms(), REPLY_TTL);
            }
            Delivery::Whisper {
                to_user_id,
                fallback_reply_to,
            } => {
                // Off the chat loop: a slow Helix call never delays chat.
                let whisperer = Arc::clone(&self.whisperer);
                let fallback = fallback.clone();
                tokio::spawn(async move {
                    if whisperer.whisper(&to_user_id, &text).await == WhisperResult::Failed {
                        let _ = fallback.send((text, fallback_reply_to)).await;
                    }
                });
            }
        }
    }

    async fn drain(&mut self) {
        // While disconnected, replies wait in the queue until they expire.
        if self.status.borrow().connected_as.is_none() {
            return;
        }
        loop {
            let now = now_ms();
            let Some(out) = self.queue.next(now) else {
                break;
            };
            let reply_to = match &out.delivery {
                Delivery::Chat { reply_to } => reply_to.clone(),
                Delivery::Whisper { .. } => continue,
            };
            match self.sender.say(&out.text, reply_to.as_deref()).await {
                Ok(()) => {}
                // Nothing safe to send: drop it.
                Err(e) if e.code == ErrorCode::InvalidArgument => {}
                // Not connected: keep it until it expires.
                Err(_) => {
                    self.queue.requeue(out, now);
                    break;
                }
            }
        }
        let dropped = self.queue.dropped;
        self.status.send_if_modified(|s| {
            let changed = s.dropped_replies != dropped;
            s.dropped_replies = dropped;
            changed
        });
    }
}
