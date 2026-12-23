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
use std::sync::Arc;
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
/// How often the diagnostic log gets a chat activity summary (SQP-072).
const ACTIVITY_EVERY: Duration = Duration::from_secs(5 * 60);

/// Chat seen since the last activity summary (SQP-072): lets a report show
/// whether messages were arriving at all while something looked stuck.
#[derive(Debug)]
struct Activity {
    messages: u64,
    commands: u64,
    failed: u64,
    since: Instant,
}

impl Activity {
    fn new() -> Self {
        Self {
            messages: 0,
            commands: 0,
            failed: 0,
            since: Instant::now(),
        }
    }
}

/// The command word of a chat line (`!reclamar 5` → `!reclamar`), bounded.
fn command_word(text: &str) -> Option<String> {
    let word = text.split_whitespace().next()?;
    word.starts_with('!')
        .then(|| word.chars().take(32).collect::<String>().to_lowercase())
}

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

/// One whisper attempt. Implemented by [`Helix`]; tests use a fake.
pub trait WhisperTransport: Send + Sync + 'static {
    fn send_whisper(
        &self,
        to_user_id: &str,
        text: &str,
    ) -> impl Future<Output = Result<WhisperOutcome>> + Send;
}

impl<T: TokenSource + 'static> WhisperTransport for Helix<T> {
    async fn send_whisper(&self, to_user_id: &str, text: &str) -> Result<WhisperOutcome> {
        Helix::send_whisper(self, to_user_id, text).await
    }
}

/// Whispers through Helix. After a 401 (e.g. no verified phone on the bot
/// account) it stops trying for [`WHISPER_PAUSE`] instead of revalidating the
/// token on every notice. One async guard covers the pause check, the call
/// and the pause update, so concurrent notices cannot slip past a 401.
pub struct HelixWhisperer<H> {
    transport: H,
    paused_until: tokio::sync::Mutex<Option<Instant>>,
}

impl<H> HelixWhisperer<H> {
    pub fn new(transport: H) -> Self {
        Self {
            transport,
            paused_until: tokio::sync::Mutex::new(None),
        }
    }
}

impl<H: WhisperTransport> Whisperer for HelixWhisperer<H> {
    async fn whisper(&self, to_user_id: &str, text: &str) -> WhisperResult {
        let mut paused_until = self.paused_until.lock().await;
        if paused_until.is_some_and(|until| Instant::now() < until) {
            return WhisperResult::Failed;
        }
        match self.transport.send_whisper(to_user_id, text).await {
            Ok(WhisperOutcome::Accepted) => WhisperResult::Delivered,
            Ok(WhisperOutcome::Unknown) => WhisperResult::Uncertain,
            Ok(WhisperOutcome::Unauthorized) => {
                *paused_until = Some(Instant::now() + WHISPER_PAUSE);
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
    activity: Activity,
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
            activity: Activity::new(),
        }
    }

    /// Follows the host's live observations (from EventSub / Helix): the
    /// router checks them at send time and again right before each spend.
    pub fn with_live(mut self, live: watch::Receiver<crate::live::LiveWindow>) -> Self {
        self.router.set_live(live);
        self
    }

    /// Sends accepted `!turbo` to the race host.
    pub fn with_turbo(mut self, tx: mpsc::UnboundedSender<crate::router::TurboRequest>) -> Self {
        self.router.set_turbo(tx);
        self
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
                _ = tick.tick() => {
                    self.drain().await;
                    self.report_activity(false);
                }
                changed = stop.changed() => {
                    if changed.is_err() || *stop.borrow() {
                        break;
                    }
                }
            }
        }
        self.report_activity(true);
        tracing::info!(target: "suit::chat", "chat service stopped");
    }

    /// Logs the chat activity summary every [`ACTIVITY_EVERY`], or now.
    fn report_activity(&mut self, now: bool) {
        if !now && self.activity.since.elapsed() < ACTIVITY_EVERY {
            return;
        }
        let a = std::mem::replace(&mut self.activity, Activity::new());
        tracing::info!(
            target: "suit::chat",
            messages = a.messages,
            commands = a.commands,
            failed = a.failed,
            seconds = a.since.elapsed().as_secs(),
            live = self.router.live_now().is_open(),
            "chat activity"
        );
    }

    async fn on_event(&mut self, ev: IrcEvent, fallback: &mpsc::Sender<(String, Option<String>)>) {
        match ev {
            IrcEvent::Connected { login } => {
                tracing::info!(target: "suit::chat", bot = %login, "IRC chat connected");
                self.status.send_modify(|s| {
                    s.connected_as = Some(login);
                });
            }
            IrcEvent::Disconnected { reason, .. } => {
                tracing::warn!(target: "suit::chat", reason = ?reason, "IRC chat disconnected");
                self.status.send_modify(|s| {
                    s.connected_as = None;
                    s.last_disconnect = Some(reason);
                });
            }
            IrcEvent::Notice { msg_id } => {
                tracing::info!(target: "suit::chat", msg_id = %msg_id, "IRC notice");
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
                self.activity.messages += 1;
                let command = command_word(&msg.text);
                if command.is_some() {
                    self.activity.commands += 1;
                }
                let result = self.router.handle(&self.pool, &msg).await;
                if let Some(command) = &command {
                    match &result {
                        Ok(Some(resp)) => tracing::info!(
                            target: "suit::chat",
                            command = %command,
                            twitch_id = %msg.twitch_user_id,
                            login = %msg.login,
                            reply = %resp.text,
                            "chat command answered"
                        ),
                        Ok(None) => tracing::info!(
                            target: "suit::chat",
                            command = %command,
                            twitch_id = %msg.twitch_user_id,
                            login = %msg.login,
                            "chat command handled without reply"
                        ),
                        Err(e) => tracing::warn!(
                            target: "suit::chat",
                            command = %command,
                            twitch_id = %msg.twitch_user_id,
                            login = %msg.login,
                            code = ?e.code,
                            error = %e.message,
                            "chat command failed"
                        ),
                    }
                } else if let Err(e) = &result {
                    tracing::warn!(
                        target: "suit::chat",
                        twitch_id = %msg.twitch_user_id,
                        code = ?e.code,
                        error = %e.message,
                        "chat message failed"
                    );
                }
                match result {
                    Ok(Some(resp)) => self.dispatch(resp.text, resp.delivery, fallback),
                    Ok(None) => {}
                    Err(_) => {
                        self.activity.failed += 1;
                        self.status.send_modify(|s| s.failed_messages += 1);
                    }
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
                        tracing::warn!(target: "suit::chat", "whisper failed; replying in chat");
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
