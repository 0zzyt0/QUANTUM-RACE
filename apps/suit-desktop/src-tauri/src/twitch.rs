//! Desktop Twitch wiring (SQP-004c): the per-profile config, the account
//! pairing flow, the live chat service and, while the chat runs, the
//! stream-state watcher that drives the live gate (SQP-007c).
//!
//! Credentials stay inside `suit_twitch::auth::TwitchAuth` (OS credential
//! store). Nothing here serializes a token or a device code: the UI only gets
//! the short user code, the fixed activation URL, logins and states.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use suit_commands::{ChatService, ChatStatus, HelixWhisperer, Router};
use suit_core::{DataEnvironment, Error, ErrorCode, Ingress, Result};
use suit_twitch::auth::{Activation, Identity, Poll, Role, TokenSource, TwitchAuth};
use suit_twitch::eventsub::{
    self, Effects, Event, EventSubLink, Outcome, StreamState, WatcherHealth,
};
use suit_twitch::helix::Helix;
use suit_twitch::irc::{DisconnectReason, IrcClient};

use crate::alerts::AlertPublisher;
use crate::presence::{
    Chatter, ChatterSource, HypeTracker, LIVE_CHATTERS_EVERY, LivePresenceTracker, ROSTER_EVERY,
    RosterSync, Sampler, keep_live_chatters, keep_roster, serialize_roster,
};
use tokio::sync::{Mutex, watch};
use tokio::task::JoinHandle;

/// The owner's channel, fixed as in QUANTUM PLAY v1.
pub const CHANNEL: &str = "0zzyt0";

/// A config file is a few dozen bytes; anything bigger is not ours.
const MAX_CONFIG_BYTES: u64 = 4096;
/// How long a clean chat stop may take (PART + task exit).
const STOP_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TwitchConfig {
    pub client_id: String,
    pub bot_login: String,
}

impl TwitchConfig {
    /// Same rules as v1: client ID `[A-Za-z0-9]{10,100}`, bot login
    /// `[a-z0-9_]{1,25}` and never the owner's channel.
    pub fn new(client_id: &str, bot_login: &str) -> Result<Self> {
        let client_id = client_id.trim();
        let bot_login = bot_login.trim().to_ascii_lowercase();
        if !(10..=100).contains(&client_id.len())
            || !client_id.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return Err(invalid("clientId", "Invalid Twitch client ID"));
        }
        if !suit_twitch::irc::valid_login(&bot_login) {
            return Err(invalid("botLogin", "Invalid bot login"));
        }
        if bot_login == CHANNEL {
            return Err(invalid(
                "botLogin",
                "The bot must be a different account from the channel",
            ));
        }
        Ok(Self {
            client_id: client_id.to_owned(),
            bot_login,
        })
    }
}

fn invalid(field: &str, message: &str) -> Error {
    Error::new(ErrorCode::InvalidArgument, message)
        .with_details(serde_json::json!({ "field": field }))
}

/// Demo and production never share a Twitch config (or credentials: the
/// vault entry is keyed by profile too).
pub fn config_path(dir: &Path, environment: DataEnvironment) -> PathBuf {
    dir.join(match environment {
        DataEnvironment::Demo => "twitch.demo.json",
        DataEnvironment::Production => "twitch.production.json",
    })
}

fn storage_error(what: &str) -> Error {
    Error::internal(format!("Twitch config {what} failed"))
}

/// `Ok(None)` when there is no config yet. A damaged file is an error: the
/// streamer re-enters the values, which overwrites it.
pub fn load_config(path: &Path) -> Result<Option<TwitchConfig>> {
    let meta = match std::fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(storage_error("read")),
    };
    if !meta.is_file() || meta.len() > MAX_CONFIG_BYTES {
        return Err(storage_error("read"));
    }
    let bytes = std::fs::read(path).map_err(|_| storage_error("read"))?;
    let stored: TwitchConfig = serde_json::from_slice(&bytes).map_err(|_| storage_error("read"))?;
    // Re-validate: the file is outside our control.
    TwitchConfig::new(&stored.client_id, &stored.bot_login).map(Some)
}

/// Write to a temporary file, then rename over the old one, so a crash
/// leaves either the old or the new config, never half of one.
pub fn save_config(path: &Path, config: &TwitchConfig) -> Result<()> {
    let dir = path.parent().ok_or_else(|| storage_error("write"))?;
    std::fs::create_dir_all(dir).map_err(|_| storage_error("write"))?;
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(config).map_err(|_| storage_error("write"))?;
    std::fs::write(&tmp, bytes).map_err(|_| storage_error("write"))?;
    std::fs::rename(&tmp, path).map_err(|_| {
        let _ = std::fs::remove_file(&tmp);
        storage_error("write")
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RoleName {
    Broadcaster,
    Bot,
}

impl RoleName {
    fn role(self) -> Role {
        match self {
            Self::Broadcaster => Role::Broadcaster,
            Self::Bot => Role::Bot,
        }
    }
    fn index(self) -> usize {
        usize::from(self == Self::Bot)
    }
}

#[derive(Debug, Clone)]
enum RoleState {
    /// The stored credentials are being validated with Twitch.
    Checking,
    Disconnected(Option<Error>),
    /// A pairing this hub started, numbered per attempt.
    Pending(u64),
    Connected(String),
    Unavailable(Error),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleStatus {
    /// `checking`, `disconnected`, `pending`, `connected` or `unavailable`.
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub login: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<Error>,
}

impl From<&RoleState> for RoleStatus {
    fn from(state: &RoleState) -> Self {
        let (state, login, error) = match state {
            RoleState::Checking => ("checking", None, None),
            RoleState::Disconnected(e) => ("disconnected", None, e.clone()),
            RoleState::Pending(_) => ("pending", None, None),
            RoleState::Connected(login) => ("connected", Some(login.clone()), None),
            RoleState::Unavailable(e) => ("unavailable", None, Some(e.clone())),
        };
        Self {
            state,
            login,
            error,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatState {
    /// `stopped`, `connecting` or `connected`.
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connected_as: Option<String>,
    /// `noToken`, `authRejected`, `reconnect` or `network`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_disconnect: Option<&'static str>,
    pub failed_messages: u64,
    pub dropped_replies: u64,
}

fn reason_name(reason: DisconnectReason) -> &'static str {
    match reason {
        DisconnectReason::NoToken => "noToken",
        DisconnectReason::AuthRejected => "authRejected",
        DisconnectReason::Reconnect => "reconnect",
        DisconnectReason::Network => "network",
    }
}

fn chat_state(running: bool, status: &ChatStatus) -> ChatState {
    let state = match (running, &status.connected_as) {
        (false, _) => "stopped",
        (true, None) => "connecting",
        (true, Some(_)) => "connected",
    };
    ChatState {
        state,
        connected_as: status.connected_as.clone().filter(|_| running),
        last_disconnect: status.last_disconnect.map(reason_name),
        failed_messages: status.failed_messages,
        dropped_replies: status.dropped_replies,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FailedTopicStatus {
    pub topic: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    pub code: ErrorCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamWatcherStatus {
    /// `stopped`, `checking`, `live`, `offline` or `error`.
    pub state: &'static str,
    /// `disconnected`, `connecting`, `connected`, `degraded` or `unavailable`.
    pub eventsub: &'static str,
    /// EventSub topics that failed to subscribe (non-fatal: live polling and
    /// healthy topics remain active).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub failed_topics: Vec<FailedTopicStatus>,
    /// Last watcher or Helix error preventing live verification, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<Error>,
    /// Last follower/subscriber roster sync error, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roster_error: Option<Error>,
}

#[derive(Debug, Clone, Default)]
struct WatcherTelemetry {
    verified_offline: bool,
    eventsub: &'static str,
    failed_topics: Vec<FailedTopicStatus>,
    error: Option<Error>,
    roster_error: Option<Error>,
}

fn eventsub_link_name(link: EventSubLink) -> &'static str {
    match link {
        EventSubLink::Connecting => "connecting",
        EventSubLink::Connected => "connected",
        EventSubLink::Degraded => "degraded",
        EventSubLink::Unavailable => "unavailable",
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TwitchStatus {
    pub channel: &'static str,
    pub client_id: Option<String>,
    pub bot_login: Option<String>,
    /// Why the saved config could not be loaded, if it could not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config_error: Option<Error>,
    pub broadcaster: RoleStatus,
    pub bot: RoleStatus,
    pub chat: ChatState,
    /// Whether the stream is online. Viewers earn QC and redeem only while
    /// live (owner decision, 2026-12-14). False until the stream state is known.
    pub live: bool,
    /// Detailed watcher state so the UI distinguishes genuine offline from
    /// unverified/error states and degraded EventSub topics (`SQP-071`).
    pub stream: StreamWatcherStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivationDto {
    pub user_code: String,
    pub url: String,
    pub expires_in_ms: u64,
    pub poll_after_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum PollDto {
    #[serde(rename_all = "camelCase")]
    Pending { retry_in_ms: u64 },
    #[serde(rename_all = "camelCase")]
    Connected { login: String },
}

fn millis(d: Duration) -> u64 {
    u64::try_from(d.as_millis()).unwrap_or(u64::MAX)
}

/// The `TwitchAuth` reason code (`DISCONNECTED`, `EXPIRED`, ...), if any.
fn auth_reason(e: &Error) -> Option<&str> {
    e.details.as_ref()?.get("twitchAuth")?.as_str()
}

/// What a failed token lookup or pairing step means for the account state.
fn state_after_error(e: Error) -> RoleState {
    match auth_reason(&e) {
        Some("DISCONNECTED") => RoleState::Disconnected(None),
        // The auth service dropped the tokens; the streamer pairs again.
        Some("UNAUTHORIZED" | "DENIED" | "EXPIRED") => RoleState::Disconnected(Some(e)),
        _ => RoleState::Unavailable(e),
    }
}

struct ChatRuntime {
    irc: IrcClient,
    stop: watch::Sender<bool>,
    status: watch::Receiver<ChatStatus>,
    task: JoinHandle<()>,
}

impl ChatRuntime {
    fn running(&self) -> bool {
        !self.task.is_finished()
    }

    async fn stop(self) {
        // PART first, while the client is still up, then end the service.
        let _ = tokio::time::timeout(STOP_TIMEOUT, self.irc.shutdown()).await;
        let _ = self.stop.send(true);
        let mut task = self.task;
        if tokio::time::timeout(STOP_TIMEOUT, &mut task).await.is_err() {
            task.abort();
        }
    }
}

/// The live gate as seen by stream watchers. Each watcher gets the epoch
/// current when it started; stopping a watcher bumps the epoch under the same
/// lock that guards every publish, so a stopped (or late) watcher can never
/// reopen the gate, even for the next profile or account.
#[derive(Clone)]
pub struct LiveSink {
    gate: Arc<suit_commands::LiveGate>,
    epoch: Arc<std::sync::Mutex<u64>>,
    telemetry: Arc<std::sync::Mutex<WatcherTelemetry>>,
    mine: u64,
}

impl LiveSink {
    /// `Live` opens a new observation from `verified_at`; anything else
    /// closes the gate. The worker only reports changes, and a reconnect
    /// that recovers the same stream is a new observation (SQP-007b).
    pub fn publish(&self, state: &StreamState) {
        let epoch = self.epoch.lock().unwrap_or_else(|e| e.into_inner());
        if *epoch != self.mine {
            // SQP-072: a stopped watcher's late report is dropped; say so.
            tracing::info!(target: "suit::live", "stale watcher report ignored");
            return;
        }
        let mut telemetry = self.telemetry.lock().unwrap_or_else(|e| e.into_inner());
        match state {
            StreamState::Live { verified_at, .. } => {
                self.gate.open(*verified_at);
                telemetry.verified_offline = false;
                telemetry.error = None;
            }
            StreamState::Offline => {
                self.gate.close();
                telemetry.verified_offline = true;
                telemetry.error = None;
            }
            StreamState::Unknown => {
                self.gate.close();
                telemetry.verified_offline = false;
            }
        }
    }

    pub fn publish_health(&self, health: &WatcherHealth) {
        let epoch = self.epoch.lock().unwrap_or_else(|e| e.into_inner());
        if *epoch != self.mine {
            return;
        }
        let mut telemetry = self.telemetry.lock().unwrap_or_else(|e| e.into_inner());
        telemetry.eventsub = eventsub_link_name(health.eventsub);
        telemetry.failed_topics = health
            .failed_topics
            .iter()
            .map(|f| FailedTopicStatus {
                topic: f.topic.to_owned(),
                status: f.status,
                code: f.code,
                reason: f.reason.clone(),
            })
            .collect();
        telemetry.error = health.last_error.clone();
    }

    pub fn publish_error(&self, error: Error) {
        let epoch = self.epoch.lock().unwrap_or_else(|e| e.into_inner());
        if *epoch != self.mine {
            return;
        }
        let mut telemetry = self.telemetry.lock().unwrap_or_else(|e| e.into_inner());
        telemetry.verified_offline = false;
        telemetry.error = Some(error);
    }

    pub fn set_roster_error(&self, error: Option<Error>) {
        let epoch = self.epoch.lock().unwrap_or_else(|e| e.into_inner());
        if *epoch != self.mine {
            return;
        }
        let mut telemetry = self.telemetry.lock().unwrap_or_else(|e| e.into_inner());
        telemetry.roster_error = error;
    }

    /// Readers of the gate (the presence sampler).
    pub fn subscribe(&self) -> watch::Receiver<suit_commands::LiveWindow> {
        self.gate.subscribe()
    }
}

/// Everything one watcher run needs. `stop` turns true (or closes) when the
/// hub stops the watcher; the run must then return promptly.
pub struct WatchArgs<A> {
    pub auth: A,
    pub client_id: String,
    pub pool: SqlitePool,
    pub sink: LiveSink,
    /// The configured bot, which never earns presence QC.
    pub bot_login: String,
    pub stop: watch::Receiver<bool>,
}

/// One stream-state watcher run until stopped or failed. The real one is
/// [`watch_stream`]; tests inject fakes.
pub type Watcher<A> = Arc<dyn Fn(WatchArgs<A>) -> BoxFuture<Result<()>> + Send + Sync>;

/// First and longest pause before a failed watcher runs again.
const WATCH_RETRY: Duration = Duration::from_secs(5);
const WATCH_RETRY_MAX: Duration = Duration::from_secs(60);

/// EventSub host policy (SQP-063): stream notices stay informational (only the
/// verified Helix stream state opens the live gate), membership updates are
/// applied by `suit_twitch`, monetization events settle real versioned QC
/// (`qcPerBit`, `qcPerGiftSub` + packages, own sub/resub bonus), and committed
/// Hype Train events feed the shared presence ×2 tracker.
struct HostEffects {
    sink: LiveSink,
    /// Wakes the roster keeper after a fresh EventSub connection.
    roster_now: Arc<tokio::sync::Notify>,
    /// Shows follows, subs, gifts, bits and raids on the OBS alerts page.
    alerts: AlertPublisher,
    /// Optional Discord webhook hub for live-start announcements (SQP-060).
    discord: Option<crate::discord::DiscordHub>,
    /// Shared Hype Train tracker read by the presence sampler (SQP-063).
    hype: HypeTracker,
    /// Broadcaster Twitch user id (excluded from earning QC).
    broadcaster_id: String,
    /// Bot Twitch login (lowercase, excluded from earning QC).
    bot_login: String,
}

fn map_sub_tier(tier: suit_twitch::Tier) -> suit_economy::SubTier {
    match tier {
        suit_twitch::Tier::One => suit_economy::SubTier::Tier1,
        suit_twitch::Tier::Two => suit_economy::SubTier::Tier2,
        suit_twitch::Tier::Three => suit_economy::SubTier::Tier3,
    }
}

fn map_reward_outcome(outcome: suit_economy::EventRewardOutcome) -> Outcome {
    match outcome {
        suit_economy::EventRewardOutcome::Credited { .. }
        | suit_economy::EventRewardOutcome::Duplicate => Outcome::Applied,
        suit_economy::EventRewardOutcome::Paused => Outcome::Paused,
        suit_economy::EventRewardOutcome::Ineligible
        | suit_economy::EventRewardOutcome::Ignored => Outcome::Ignored,
    }
}

fn viewer_input(user: &suit_twitch::User) -> suit_economy::ViewerInput<'_> {
    suit_economy::ViewerInput {
        twitch_user_id: &user.id,
        login: &user.login,
        display_name: &user.display_name,
        is_follower: None,
    }
}

impl HostEffects {
    fn is_excluded(&self, user: &suit_twitch::User) -> bool {
        user.id == self.broadcaster_id || user.login.eq_ignore_ascii_case(&self.bot_login)
    }
}

impl Effects for HostEffects {
    fn stream_state(&mut self, state: StreamState) {
        if matches!(state, StreamState::Offline) {
            self.hype.clear();
        }
        self.sink.publish(&state);
    }

    /// Membership changes may have been missed while disconnected.
    fn connected(&mut self) {
        self.roster_now.notify_one();
    }

    fn watcher_health(&mut self, health: WatcherHealth) {
        if !health.failed_topics.is_empty() {
            for f in &health.failed_topics {
                tracing::warn!(
                    topic = f.topic,
                    status = ?f.status,
                    code = ?f.code,
                    reason = ?f.reason,
                    "Twitch EventSub topic subscription failed; continuing with Helix live polling"
                );
            }
        } else if health.eventsub == EventSubLink::Unavailable {
            tracing::warn!(
                "Twitch EventSub WebSocket unavailable; continuing live verification via Helix polling"
            );
        }
        if let Some(err) = &health.last_error {
            tracing::warn!(
                code = ?err.code,
                details = ?err.details,
                "Twitch stream watcher verification error"
            );
        }
        self.sink.publish_health(&health);
    }

    async fn apply(
        &mut self,
        conn: &mut sqlx::SqliteConnection,
        event: &Ingress<Event>,
    ) -> Result<Outcome> {
        match &event.payload {
            Event::StreamOnline { .. } | Event::StreamOffline | Event::Raid { .. } => {
                Ok(Outcome::Ignored)
            }
            Event::Follow { .. } | Event::End { .. } | Event::HypeTrain { .. } => {
                Ok(Outcome::Applied)
            }
            Event::Cheer { sender, bits } => {
                if sender.as_ref().is_some_and(|u| self.is_excluded(u)) {
                    return Ok(Outcome::Ignored);
                }
                let out = suit_economy::award_cheer(
                    conn,
                    &suit_economy::CheerEvent {
                        event_id: &event.event_id,
                        sender: sender.as_ref().map(viewer_input),
                        bits: *bits,
                        at: event.sent_at,
                    },
                )
                .await?;
                Ok(map_reward_outcome(out))
            }
            Event::Gift { giver, tier, count } => {
                if *count == 0 || giver.as_ref().is_some_and(|u| self.is_excluded(u)) {
                    return Ok(Outcome::Ignored);
                }
                let out = suit_economy::award_gift_sub(
                    conn,
                    &suit_economy::GiftSubEvent {
                        event_id: &event.event_id,
                        gifter: giver.as_ref().map(viewer_input),
                        tier: map_sub_tier(*tier),
                        quantity: *count,
                        at: event.sent_at,
                    },
                )
                .await?;
                Ok(map_reward_outcome(out))
            }
            Event::Subscribe {
                user,
                tier,
                is_gift,
            } => {
                if *is_gift || self.is_excluded(user) {
                    return Ok(Outcome::Ignored);
                }
                let out = suit_economy::award_subscription(
                    conn,
                    &suit_economy::SubscriptionEvent {
                        event_id: &event.event_id,
                        viewer: viewer_input(user),
                        tier: map_sub_tier(*tier),
                        is_gift: false,
                        is_resub: false,
                        at: event.sent_at,
                    },
                )
                .await?;
                Ok(map_reward_outcome(out))
            }
            Event::Resub { user, tier, .. } => {
                if self.is_excluded(user) {
                    return Ok(Outcome::Ignored);
                }
                let out = suit_economy::award_subscription(
                    conn,
                    &suit_economy::SubscriptionEvent {
                        event_id: &event.event_id,
                        viewer: viewer_input(user),
                        tier: map_sub_tier(*tier),
                        is_gift: false,
                        is_resub: true,
                        at: event.sent_at,
                    },
                )
                .await?;
                Ok(map_reward_outcome(out))
            }
        }
    }

    /// Once per newly committed receipt, so an event is alerted once.
    fn committed(&mut self, event: &Ingress<Event>, _outcome: Outcome) {
        if let Event::HypeTrain {
            phase,
            id,
            started_at,
            until,
            ..
        } = &event.payload
        {
            self.hype
                .record(id, *started_at, *until, *phase == eventsub::Phase::End);
        }
        self.alerts.committed(event);
        if let Event::StreamOnline { .. } = event.payload {
            let stale = suit_core::now_millis().saturating_sub(event.sent_at)
                > crate::alerts::STALE_AFTER_MS;
            if !stale && let Some(discord) = &self.discord {
                discord.notify_stream_live(CHANNEL);
            }
        }
    }
}

/// The real watcher: the verified broadcaster's EventSub session (SQP-007b).
pub async fn watch_stream(
    args: WatchArgs<TwitchAuth>,
    alerts: AlertPublisher,
    discord: Option<crate::discord::DiscordHub>,
    live_presence: LivePresenceTracker,
) -> Result<()> {
    let identity = args.auth.identity(Role::Broadcaster).await?;
    if identity.login != CHANNEL {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "The connected broadcaster is not the channel",
        ));
    }
    let helix = Arc::new(Helix::new(&args.client_id, args.auth)?);
    let source: ChatterSource = {
        let helix = helix.clone();
        let channel = identity.user_id.clone();
        Arc::new(move || {
            let (helix, channel) = (helix.clone(), channel.clone());
            Box::pin(async move {
                let users = helix.chatters(&channel).await?.payload.users;
                Ok(users
                    .into_iter()
                    .map(|u| Chatter {
                        id: u.id,
                        login: u.login,
                        display_name: u.display_name,
                    })
                    .collect())
            })
        })
    };
    // The keeper and the sampler share it: one reconciliation at a time.
    // Followers are authoritative for presence QC and commands; subscriber sync
    // failures (e.g. non-Affiliate channels or transient 403/400) are logged
    // and exposed in UI without aborting followers or presence QC (`SQP-071`).
    let roster: RosterSync = serialize_roster({
        let (helix, channel, pool, status_sink) = (
            helix.clone(),
            identity.user_id.clone(),
            args.pool.clone(),
            args.sink.clone(),
        );
        Arc::new(move || {
            let (helix, channel, pool, status_sink) = (
                helix.clone(),
                channel.clone(),
                pool.clone(),
                status_sink.clone(),
            );
            Box::pin(async move {
                if let Err(e) = helix.sync_followers(&channel, &pool).await {
                    tracing::warn!(
                        code = ?e.code,
                        details = ?e.details,
                        "Twitch followers sync failed"
                    );
                    status_sink.set_roster_error(Some(e.clone()));
                    return Err(e);
                }
                if let Err(e) = helix.sync_subscribers(&channel, &pool).await {
                    tracing::warn!(
                        code = ?e.code,
                        details = ?e.details,
                        "Twitch subscribers sync failed; continuing with synced followers"
                    );
                    status_sink.set_roster_error(Some(e));
                } else {
                    status_sink.set_roster_error(None);
                }
                Ok(())
            })
        })
    });
    // SQP-007 host contract: reconcile the roster at start, after each fresh
    // EventSub connection and periodically, live or not.
    let roster_now = Arc::new(tokio::sync::Notify::new());
    let keeper = keep_roster(
        roster.clone(),
        roster_now.clone(),
        ROSTER_EVERY,
        args.stop.clone(),
    );
    // SQP-009 / SQP-063 / SQP-070: presence QC and silent 5-minute live chatter
    // snapshots share the same live gate and update LivePresenceTracker.
    let hype = HypeTracker::default();
    let presence = Sampler::new(
        roster,
        source.clone(),
        args.pool.clone(),
        args.sink.subscribe(),
        Arc::new(suit_core::now_millis),
        &identity.user_id,
        &args.bot_login,
    )
    .with_hype(hype.clone())
    .with_live_presence(live_presence.clone())
    .run(args.stop.clone());
    let chatters_keeper = keep_live_chatters(
        source,
        args.pool.clone(),
        args.sink.subscribe(),
        live_presence,
        identity.user_id.clone(),
        args.bot_login.clone(),
        LIVE_CHATTERS_EVERY,
        args.stop.clone(),
    );
    let mut effects = HostEffects {
        sink: args.sink,
        roster_now,
        alerts,
        discord,
        hype,
        broadcaster_id: identity.user_id.clone(),
        bot_login: args.bot_login,
    };
    let stream = eventsub::run(
        &helix,
        &identity.user_id,
        &args.pool,
        &mut effects,
        args.stop,
    );
    tokio::select! {
        r = stream => r,
        () = presence => Ok(()),
        () = keeper => Ok(()),
        () = chatters_keeper => Ok(()),
    }
}

struct StreamRuntime {
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

impl StreamRuntime {
    /// Runs the watcher, again after failures with a growing pause, until
    /// stopped. Each failure closes the gate before the pause.
    fn spawn<A: AuthService>(
        watcher: Watcher<A>,
        auth: A,
        client_id: String,
        pool: SqlitePool,
        sink: LiveSink,
        bot_login: String,
        retry: Duration,
    ) -> Self {
        let (stop, stop_rx) = watch::channel(false);
        let task = tokio::spawn(async move {
            let mut pause = retry;
            loop {
                let started = tokio::time::Instant::now();
                let result = watcher(WatchArgs {
                    auth: auth.clone(),
                    client_id: client_id.clone(),
                    pool: pool.clone(),
                    sink: sink.clone(),
                    bot_login: bot_login.clone(),
                    stop: stop_rx.clone(),
                })
                .await;
                sink.publish(&StreamState::Unknown);
                let stopped = *stop_rx.borrow() || stop_rx.has_changed().is_err();
                match result {
                    Ok(()) => return,
                    Err(_) if stopped => return,
                    Err(e) => {
                        tracing::warn!(
                            code = ?e.code,
                            details = ?e.details,
                            "Twitch stream watcher stopped"
                        );
                        sink.publish_error(e);
                    }
                }
                if started.elapsed() >= WATCH_RETRY_MAX {
                    pause = retry;
                }
                let mut stop_rx = stop_rx.clone();
                tokio::select! {
                    _ = stop_rx.wait_for(|b| *b) => return,
                    _ = tokio::time::sleep(pause) => {}
                }
                pause = (pause * 2).min(WATCH_RETRY_MAX.max(retry));
            }
        });
        Self { stop, task }
    }

    async fn stop(self) {
        let _ = self.stop.send(true);
        let mut task = self.task;
        if tokio::time::timeout(STOP_TIMEOUT, &mut task).await.is_err() {
            task.abort();
            let _ = task.await;
        }
    }
}

/// What the hub needs from the authorization service. [`TwitchAuth`] is the
/// real one; tests use a fake. `identity` hands out the verified login
/// only, never the token.
pub trait AuthService: TokenSource + Clone + Send + Sync + 'static {
    fn begin(&self, role: Role) -> impl Future<Output = Result<Activation>> + Send;
    fn poll(&self, role: Role) -> impl Future<Output = Result<Poll>> + Send;
    fn cancel(&self, role: Role) -> impl Future<Output = Result<()>> + Send;
    fn disconnect(&self, role: Role) -> impl Future<Output = Result<()>> + Send;
    fn shutdown(&self) -> impl Future<Output = Result<()>> + Send;
    fn identity(&self, role: Role) -> impl Future<Output = Result<Identity>> + Send;
    /// Starts pairing a *different* bot account in place of the pinned one
    /// (SQP-006c). Only after explicit confirmation; then poll/cancel as Bot.
    fn begin_bot_switch(&self, login: &str) -> impl Future<Output = Result<Activation>> + Send;
}

impl AuthService for TwitchAuth {
    async fn begin(&self, role: Role) -> Result<Activation> {
        TwitchAuth::begin(self, role).await
    }
    async fn poll(&self, role: Role) -> Result<Poll> {
        TwitchAuth::poll(self, role).await
    }
    async fn cancel(&self, role: Role) -> Result<()> {
        TwitchAuth::cancel(self, role).await
    }
    async fn disconnect(&self, role: Role) -> Result<()> {
        TwitchAuth::disconnect(self, role).await
    }
    async fn shutdown(&self) -> Result<()> {
        TwitchAuth::shutdown(self).await
    }
    async fn identity(&self, role: Role) -> Result<Identity> {
        let token = match role {
            Role::Bot => self.bot_token().await?,
            Role::Broadcaster => self.broadcaster_token().await?,
        };
        // The token is dropped (and zeroized) here.
        Ok(token.identity().clone())
    }
    async fn begin_bot_switch(&self, login: &str) -> Result<Activation> {
        TwitchAuth::begin_bot_switch(self, login).await
    }
}

type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;
/// Opens the auth service for a config and profile.
pub type Opener<A> =
    Arc<dyn Fn(TwitchConfig, DataEnvironment) -> BoxFuture<Result<A>> + Send + Sync>;

struct Inner<A> {
    config: Option<TwitchConfig>,
    config_error: Option<Error>,
    auth: Option<A>,
    /// Bumped whenever `auth` is replaced, so late answers from an old
    /// service never overwrite the state of a new one.
    generation: u64,
    /// Numbers pairing attempts, so a poll only completes its own attempt.
    attempts: u64,
    roles: [Option<RoleState>; 2],
    chat: Option<ChatRuntime>,
    /// The stream-state watcher, running alongside the chat.
    stream: Option<StreamRuntime>,
    /// The profile database of the running chat, for restarting the watcher.
    pool: Option<SqlitePool>,
    /// The last status of a chat that has stopped.
    last_chat: ChatStatus,
}

impl<A> Default for Inner<A> {
    fn default() -> Self {
        Self {
            config: None,
            config_error: None,
            auth: None,
            generation: 0,
            attempts: 0,
            roles: [None, None],
            chat: None,
            stream: None,
            pool: None,
            last_chat: ChatStatus::default(),
        }
    }
}

impl<A> Inner<A> {
    fn role(&self, role: RoleName) -> RoleState {
        self.roles[role.index()]
            .clone()
            .unwrap_or(RoleState::Disconnected(None))
    }

    /// The login a role must have: the fixed channel, or the configured bot.
    fn expected(&self, role: RoleName) -> Option<&str> {
        match role {
            RoleName::Broadcaster => Some(CHANNEL),
            RoleName::Bot => self.config.as_ref().map(|c| c.bot_login.as_str()),
        }
    }

    /// A connected account that is not the expected one. Twitch logins can
    /// be renamed while the pinned user ID stays: the streamer reconciles by
    /// updating the config (or by switching accounts), never silently.
    fn mismatch(&self, role: RoleName) -> Option<Error> {
        let RoleState::Connected(login) = self.role(role) else {
            return None;
        };
        let expected = self.expected(role)?;
        (login != expected).then(|| {
            let (code, what) = match role {
                RoleName::Bot => ("BOT_MISMATCH", "bot"),
                RoleName::Broadcaster => ("BROADCASTER_MISMATCH", "broadcaster"),
            };
            Error::new(
                ErrorCode::InvalidStateTransition,
                format!("The connected {what} account is {login}, not {expected}"),
            )
            .with_details(serde_json::json!({
                "twitch": code, "expected": expected, "actual": login
            }))
        })
    }

    fn role_status(&self, role: RoleName) -> RoleStatus {
        let mut status = RoleStatus::from(&self.role(role));
        if let Some(e) = self.mismatch(role) {
            status.error = Some(e);
        }
        status
    }
}

/// Owns the Twitch side of one profile. All methods are safe to call
/// concurrently; network calls run without holding the state lock.
pub struct TwitchHub<A = TwitchAuth> {
    dir: PathBuf,
    environment: DataEnvironment,
    opener: Opener<A>,
    inner: Arc<Mutex<Inner<A>>>,
    /// One pairing operation (begin, poll, cancel, disconnect) per role at a time.
    pairing: [Mutex<()>; 2],
    /// The stream's verified live observations, shared with the chat
    /// service (which re-checks them right before every spend).
    live: Arc<suit_commands::LiveGate>,
    /// Live Twitch user IDs currently present in the stream (updated silently every 5 min).
    live_presence: LivePresenceTracker,
    /// Bumped (with the gate closed) whenever a stream watcher stops.
    live_epoch: Arc<std::sync::Mutex<u64>>,
    /// Latest watcher diagnostics, guarded by `live_epoch` (`SQP-071`).
    watcher_telemetry: Arc<std::sync::Mutex<WatcherTelemetry>>,
    /// Runs the stream-state watcher; `None` watches nothing (live stays
    /// closed).
    watcher: Option<Watcher<A>>,
    watch_retry: Duration,
    /// Where the chat router sends accepted `!turbo` (the race host).
    turbo: Option<tokio::sync::mpsc::UnboundedSender<suit_commands::TurboRequest>>,
}

/// Checks the stored credentials of both roles once after the auth service
/// opens. Only a role still in `Checking` is updated: a pairing the streamer
/// started meanwhile keeps its own state.
async fn probe<A: AuthService>(auth: A, generation: u64, inner: Arc<Mutex<Inner<A>>>) {
    for role in [RoleName::Bot, RoleName::Broadcaster] {
        let state = match auth.identity(role.role()).await {
            Ok(identity) => RoleState::Connected(identity.login),
            Err(e) => state_after_error(e),
        };
        let mut inner = inner.lock().await;
        if inner.generation == generation && matches!(inner.role(role), RoleState::Checking) {
            inner.roles[role.index()] = Some(state);
        }
    }
}

fn not_configured() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "Twitch is not configured",
    )
    .with_details(serde_json::json!({ "twitch": "NOT_CONFIGURED" }))
}

fn not_pairing() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "No pairing in progress for this account",
    )
    .with_details(serde_json::json!({ "twitch": "NOT_PAIRING" }))
}

fn confirmation_required() -> Error {
    Error::new(ErrorCode::InvalidArgument, "Confirm the bot change first")
        .with_details(serde_json::json!({ "twitch": "CONFIRMATION_REQUIRED" }))
}

fn auth_unavailable(state: &RoleState) -> Error {
    match state {
        RoleState::Unavailable(e) => e.clone(),
        _ => not_configured(),
    }
}

impl TwitchHub<TwitchAuth> {
    /// Without alerts (tests).
    #[cfg(test)]
    pub fn new(dir: PathBuf, environment: DataEnvironment) -> Self {
        Self::with_alerts(dir, environment, AlertPublisher::default(), None, None)
    }

    /// The app's hub: EventSub alerts go to the overlay through `alerts`.
    pub fn with_alerts(
        dir: PathBuf,
        environment: DataEnvironment,
        alerts: AlertPublisher,
        generation: Option<uuid::Uuid>,
        discord: Option<crate::discord::DiscordHub>,
    ) -> Self {
        let hub = Self::with_opener(
            dir,
            environment,
            Arc::new(move |config: TwitchConfig, environment| {
                Box::pin(async move {
                    TwitchAuth::open_profile(
                        &config.client_id,
                        environment,
                        CHANNEL,
                        &config.bot_login,
                        generation,
                    )
                    .await
                })
            }),
        );
        let live_presence = hub.live_presence.clone();
        hub.with_watcher(Arc::new(move |args| {
            Box::pin(watch_stream(
                args,
                alerts.clone(),
                discord.clone(),
                live_presence.clone(),
            ))
        }))
    }
}

impl<A: AuthService> TwitchHub<A> {
    pub fn with_opener(dir: PathBuf, environment: DataEnvironment, opener: Opener<A>) -> Self {
        Self {
            dir,
            environment,
            opener,
            inner: Arc::new(Mutex::new(Inner::default())),
            pairing: [Mutex::new(()), Mutex::new(())],
            live: Arc::new(suit_commands::LiveGate::new()),
            live_presence: LivePresenceTracker::default(),
            live_epoch: Arc::new(std::sync::Mutex::new(0)),
            watcher_telemetry: Arc::new(std::sync::Mutex::new(WatcherTelemetry::default())),
            watcher: None,
            watch_retry: WATCH_RETRY,
            turbo: None,
        }
    }

    /// Sends accepted `!turbo` to the race host.
    pub fn with_turbo(
        mut self,
        tx: tokio::sync::mpsc::UnboundedSender<suit_commands::TurboRequest>,
    ) -> Self {
        self.turbo = Some(tx);
        self
    }

    /// Watch the stream state with `watcher` while the chat runs.
    pub fn with_watcher(mut self, watcher: Watcher<A>) -> Self {
        self.watcher = Some(watcher);
        self
    }

    /// The stream's live observation now (closed while unknown).
    pub fn live_now(&self) -> suit_commands::LiveWindow {
        self.live.current()
    }

    /// Twitch user IDs currently present in the live stream (empty when offline).
    pub fn live_present_ids(&self) -> std::collections::HashSet<String> {
        if !self.live.current().is_open() {
            return std::collections::HashSet::new();
        }
        self.live_presence.snapshot()
    }

    /// Closes the gate and invalidates every running watcher's sink.
    fn close_live(&self) {
        let mut epoch = self.live_epoch.lock().unwrap_or_else(|e| e.into_inner());
        *epoch += 1;
        self.live.close();
        self.live_presence.clear();
        let mut telemetry = self
            .watcher_telemetry
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *telemetry = WatcherTelemetry::default();
    }

    fn sink(&self) -> LiveSink {
        let epoch = self.live_epoch.lock().unwrap_or_else(|e| e.into_inner());
        LiveSink {
            gate: self.live.clone(),
            epoch: self.live_epoch.clone(),
            telemetry: self.watcher_telemetry.clone(),
            mine: *epoch,
        }
    }

    /// Starts the stream watcher if there is none, with the current auth
    /// service. Without a watcher, auth or config the gate stays closed.
    fn start_stream(&self, inner: &mut Inner<A>, pool: SqlitePool) {
        if inner.stream.as_ref().is_some_and(|s| !s.task.is_finished()) {
            return;
        }
        let (Some(watcher), Some(auth), Some(config)) = (&self.watcher, &inner.auth, &inner.config)
        else {
            return;
        };
        inner.stream = Some(StreamRuntime::spawn(
            watcher.clone(),
            auth.clone(),
            config.client_id.clone(),
            pool,
            self.sink(),
            config.bot_login.clone(),
            self.watch_retry,
        ));
    }

    /// Closes the gate first, then stops and awaits the watcher, so it can
    /// neither keep the gate open nor reopen it.
    async fn stop_stream(&self, inner: &mut Inner<A>) {
        self.close_live();
        if let Some(stream) = inner.stream.take() {
            stream.stop().await;
        }
    }

    /// Opens (`Some(since)`) or closes the gate directly. Tests only: in the
    /// app the stream watcher publishes through its epoch-checked sink.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn set_live(&self, since: Option<suit_core::Millis>) {
        match since {
            Some(since) => {
                self.live.open(since);
            }
            None => self.live.close(),
        }
    }

    fn path(&self) -> PathBuf {
        config_path(&self.dir, self.environment)
    }

    /// Loads the saved config and opens the auth service (app start).
    pub async fn open(&self) {
        let mut inner = self.inner.lock().await;
        match load_config(&self.path()) {
            Ok(config) => inner.config = config,
            Err(e) => {
                tracing::warn!(error = %e, "Twitch config could not be loaded");
                inner.config_error = Some(e);
            }
        }
        self.start_auth(&mut inner).await;
    }

    /// Saves new values, then stops the chat and reopens the auth service.
    /// A failed save changes nothing. The same values reopen a service that
    /// is not running (e.g. after the credential store was unavailable).
    ///
    /// Takes the Bot pairing lock first (the order everywhere is pairing,
    /// then `inner`), so it never interleaves with a bot switch.
    pub async fn configure(&self, client_id: &str, bot_login: &str) -> Result<TwitchStatus> {
        let _pairing = self.pairing[RoleName::Bot.index()].lock().await;
        self.configure_locked(client_id, bot_login).await
    }

    /// [`Self::configure`] for a caller that already holds the Bot pairing lock.
    async fn configure_locked(&self, client_id: &str, bot_login: &str) -> Result<TwitchStatus> {
        let config = TwitchConfig::new(client_id, bot_login)?;
        let mut inner = self.inner.lock().await;
        let changed = inner.config.as_ref() != Some(&config);
        if changed {
            save_config(&self.path(), &config)?;
        }
        if changed || inner.auth.is_none() {
            // Another account or app: the old observation no longer applies.
            self.stop_stream(&mut inner).await;
            Self::stop_all(&mut inner).await;
            inner.config = Some(config);
            inner.config_error = None;
            self.start_auth(&mut inner).await;
        }
        Ok(self.snapshot(&inner))
    }

    async fn start_auth(&self, inner: &mut Inner<A>) {
        inner.generation += 1;
        inner.auth = None;
        let Some(config) = inner.config.clone() else {
            inner.roles = [None, None];
            return;
        };
        match (self.opener)(config, self.environment).await {
            Ok(auth) => {
                inner.roles = [Some(RoleState::Checking), Some(RoleState::Checking)];
                inner.auth = Some(auth.clone());
                // Validating stored tokens goes online: never block the caller.
                tokio::spawn(probe(auth, inner.generation, self.inner.clone()));
            }
            Err(e) => {
                tracing::warn!(error = %e, "Twitch authorization is unavailable");
                inner.roles = [
                    Some(RoleState::Unavailable(e.clone())),
                    Some(RoleState::Unavailable(e)),
                ];
            }
        }
    }

    /// Callers stop the stream watcher first ([`Self::stop_stream`]).
    async fn stop_all(inner: &mut Inner<A>) {
        debug_assert!(inner.stream.is_none());
        inner.pool = None;
        if let Some(chat) = inner.chat.take() {
            inner.last_chat = chat.status.borrow().clone();
            chat.stop().await;
        }
        if let Some(auth) = inner.auth.take() {
            let _ = auth.shutdown().await;
        }
    }

    fn snapshot(&self, inner: &Inner<A>) -> TwitchStatus {
        let chat = match &inner.chat {
            Some(c) => chat_state(c.running(), &c.status.borrow()),
            None => chat_state(false, &inner.last_chat),
        };
        let live = self.live.current().is_open();
        let watcher_running = inner.stream.as_ref().is_some_and(|s| !s.task.is_finished());
        let telemetry = self
            .watcher_telemetry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let state = if live {
            "live"
        } else if !watcher_running {
            "stopped"
        } else if telemetry.error.is_some() {
            "error"
        } else if telemetry.verified_offline {
            "offline"
        } else {
            "checking"
        };
        let eventsub = if !watcher_running {
            "disconnected"
        } else if telemetry.eventsub.is_empty() {
            "connecting"
        } else {
            telemetry.eventsub
        };
        TwitchStatus {
            channel: CHANNEL,
            client_id: inner.config.as_ref().map(|c| c.client_id.clone()),
            bot_login: inner.config.as_ref().map(|c| c.bot_login.clone()),
            config_error: inner.config_error.clone(),
            broadcaster: inner.role_status(RoleName::Broadcaster),
            bot: inner.role_status(RoleName::Bot),
            chat,
            live,
            stream: StreamWatcherStatus {
                state,
                eventsub,
                failed_topics: telemetry.failed_topics,
                error: telemetry.error,
                roster_error: telemetry.roster_error,
            },
        }
    }

    pub async fn status(&self) -> TwitchStatus {
        let inner = self.inner.lock().await;
        self.snapshot(&inner)
    }

    /// The auth handle and its generation, or why there is none.
    async fn auth(&self, role: RoleName) -> Result<(A, u64)> {
        let inner = self.inner.lock().await;
        match &inner.auth {
            Some(auth) => Ok((auth.clone(), inner.generation)),
            None => Err(auth_unavailable(&inner.role(role))),
        }
    }

    pub async fn begin(&self, role: RoleName) -> Result<ActivationDto> {
        let _pairing = self.pairing[role.index()].lock().await;
        let (auth, generation) = self.auth(role).await?;
        let activation = auth.begin(role.role()).await?;
        {
            let mut inner = self.inner.lock().await;
            if inner.generation == generation {
                inner.attempts += 1;
                inner.roles[role.index()] = Some(RoleState::Pending(inner.attempts));
            }
        }
        Ok(ActivationDto {
            user_code: activation.user_code,
            url: activation.url,
            expires_in_ms: millis(activation.expires_in),
            poll_after_ms: millis(activation.poll_after),
        })
    }

    /// Replaces the bot with another account (SQP-006c), after the streamer
    /// confirmed it. Under the Bot pairing lock: stop the chat, disconnect
    /// the bot (its pin stays), save the new login and reopen auth, then
    /// start the switch. Poll and cancel it as an ordinary Bot pairing. If
    /// the streamer cancels, the old bot stays offline with its pin intact.
    pub async fn switch_bot(&self, bot_login: &str, confirm: bool) -> Result<ActivationDto> {
        if !confirm {
            return Err(confirmation_required());
        }
        let _pairing = self.pairing[RoleName::Bot.index()].lock().await;
        let config = {
            let inner = self.inner.lock().await;
            let client_id = inner
                .config
                .as_ref()
                .map(|c| c.client_id.clone())
                .ok_or_else(not_configured)?;
            TwitchConfig::new(&client_id, bot_login)?
        };
        self.chat_stop().await;
        let (auth, generation) = self.auth(RoleName::Bot).await?;
        let disconnected = auth.disconnect(Role::Bot).await;
        let state = match &disconnected {
            Ok(()) => RoleState::Disconnected(None),
            // The tokens are gone locally even if Twitch did not confirm.
            Err(e) if auth_reason(e) == Some("REVOKE_FAILED") => {
                RoleState::Disconnected(Some(e.clone()))
            }
            Err(e) => state_after_error(e.clone()),
        };
        {
            let mut inner = self.inner.lock().await;
            if inner.generation == generation {
                inner.roles[RoleName::Bot.index()] = Some(state);
            }
        }
        if let Err(e) = disconnected
            && auth_reason(&e) != Some("REVOKE_FAILED")
        {
            return Err(e);
        }
        // Saves first and reopens only if the login changed (or auth is down).
        self.configure_locked(&config.client_id, &config.bot_login)
            .await?;
        let (auth, generation) = self.auth(RoleName::Bot).await?;
        let activation = auth.begin_bot_switch(&config.bot_login).await?;
        {
            let mut inner = self.inner.lock().await;
            if inner.generation == generation {
                inner.attempts += 1;
                inner.roles[RoleName::Bot.index()] = Some(RoleState::Pending(inner.attempts));
            }
        }
        Ok(ActivationDto {
            user_code: activation.user_code,
            url: activation.url,
            expires_in_ms: millis(activation.expires_in),
            poll_after_ms: millis(activation.poll_after),
        })
    }

    /// Only a pairing this hub started can be polled, and the answer only
    /// completes that same attempt: a late or duplicate poll never changes
    /// a connected account.
    pub async fn poll(&self, role: RoleName) -> Result<PollDto> {
        let _pairing = self.pairing[role.index()].lock().await;
        let (auth, generation, attempt) = {
            let inner = self.inner.lock().await;
            let Some(auth) = &inner.auth else {
                return Err(auth_unavailable(&inner.role(role)));
            };
            let RoleState::Pending(attempt) = inner.role(role) else {
                return Err(not_pairing());
            };
            (auth.clone(), inner.generation, attempt)
        };
        let result = auth.poll(role.role()).await;
        let next = match &result {
            Ok(Poll::Wait(_)) => None,
            Ok(Poll::Connected(identity)) => Some(RoleState::Connected(identity.login.clone())),
            Err(e) => Some(state_after_error(e.clone())),
        };
        if let Some(next) = next {
            let mut inner = self.inner.lock().await;
            if inner.generation == generation
                && matches!(inner.role(role), RoleState::Pending(a) if a == attempt)
            {
                inner.roles[role.index()] = Some(next);
                // A broadcaster paired while the chat runs: watch the stream
                // now, replacing a watcher that may be waiting to retry.
                if role == RoleName::Broadcaster
                    && matches!(inner.role(role), RoleState::Connected(_))
                    && inner.chat.as_ref().is_some_and(ChatRuntime::running)
                    && let Some(pool) = inner.pool.clone()
                {
                    self.stop_stream(&mut inner).await;
                    self.start_stream(&mut inner, pool);
                }
            }
        }
        match result? {
            Poll::Wait(wait) => Ok(PollDto::Pending {
                retry_in_ms: millis(wait),
            }),
            Poll::Connected(identity) => Ok(PollDto::Connected {
                login: identity.login,
            }),
        }
    }

    pub async fn cancel(&self, role: RoleName) -> Result<TwitchStatus> {
        let _pairing = self.pairing[role.index()].lock().await;
        let (auth, generation) = self.auth(role).await?;
        auth.cancel(role.role()).await?;
        {
            let mut inner = self.inner.lock().await;
            if inner.generation == generation && matches!(inner.role(role), RoleState::Pending(_)) {
                inner.roles[role.index()] = Some(RoleState::Disconnected(None));
            }
        }
        Ok(self.status().await)
    }

    /// Revokes and forgets a role's tokens. Disconnecting the bot stops the chat.
    pub async fn disconnect(&self, role: RoleName) -> Result<TwitchStatus> {
        let _pairing = self.pairing[role.index()].lock().await;
        match role {
            RoleName::Bot => {
                self.chat_stop().await;
            }
            // The watcher reads with the broadcaster's authorization.
            RoleName::Broadcaster => self.stop_stream(&mut *self.inner.lock().await).await,
        }
        let (auth, generation) = self.auth(role).await?;
        let result = auth.disconnect(role.role()).await;
        let state = match &result {
            Ok(()) => RoleState::Disconnected(None),
            // Tokens are gone locally even if Twitch did not confirm the revoke.
            Err(e) if auth_reason(e) == Some("REVOKE_FAILED") => {
                RoleState::Disconnected(Some(e.clone()))
            }
            Err(e) => state_after_error(e.clone()),
        };
        {
            let mut inner = self.inner.lock().await;
            if inner.generation == generation {
                inner.roles[role.index()] = Some(state);
            }
        }
        result?;
        Ok(self.status().await)
    }

    /// Joins the owner's channel as the configured bot and starts answering
    /// commands. Refused while the connected bot is another account. Waits
    /// for a bot switch in progress (Bot pairing lock), so it never starts
    /// on a bot that is being disconnected.
    pub async fn chat_start(&self, pool: SqlitePool) -> Result<TwitchStatus> {
        let _pairing = self.pairing[RoleName::Bot.index()].lock().await;
        let mut inner = self.inner.lock().await;
        if inner.chat.as_ref().is_some_and(ChatRuntime::running) {
            return Ok(self.snapshot(&inner));
        }
        self.stop_stream(&mut inner).await;
        if let Some(old) = inner.chat.take() {
            inner.last_chat = old.status.borrow().clone();
            old.stop().await;
        }
        let (auth, config) = match (&inner.auth, &inner.config) {
            (Some(auth), Some(config)) => (auth.clone(), config.clone()),
            _ => return Err(auth_unavailable(&inner.role(RoleName::Bot))),
        };
        if !matches!(inner.role(RoleName::Bot), RoleState::Connected(_)) {
            return Err(Error::new(
                ErrorCode::InvalidStateTransition,
                "Connect the bot account first",
            )
            .with_details(serde_json::json!({ "twitch": "BOT_NOT_CONNECTED" })));
        }
        if let Some(e) = inner.mismatch(RoleName::Bot) {
            return Err(e);
        }
        let helix = Helix::new(&config.client_id, auth.clone())?;
        let (irc, events) = IrcClient::spawn(auth, CHANNEL)?;
        let mut service = ChatService::new(
            pool.clone(),
            Router::default(),
            irc.clone(),
            HelixWhisperer::new(helix),
        )
        .with_live(self.live.subscribe());
        if let Some(tx) = &self.turbo {
            service = service.with_turbo(tx.clone());
        }
        let status = service.status();
        let (stop, stop_rx) = watch::channel(false);
        let task = tokio::spawn(service.run(events, stop_rx));
        inner.chat = Some(ChatRuntime {
            irc,
            stop,
            status,
            task,
        });
        inner.pool = Some(pool.clone());
        self.start_stream(&mut inner, pool);
        tracing::info!("Twitch chat started");
        Ok(self.snapshot(&inner))
    }

    pub async fn chat_stop(&self) -> TwitchStatus {
        let mut inner = self.inner.lock().await;
        self.stop_stream(&mut inner).await;
        inner.pool = None;
        if let Some(chat) = inner.chat.take() {
            inner.last_chat = chat.status.borrow().clone();
            chat.stop().await;
            tracing::info!("Twitch chat stopped");
        }
        self.snapshot(&inner)
    }

    /// App exit or profile switch: leave the channel and close the auth
    /// service, so queued credential writes finish first.
    pub async fn shutdown(&self) {
        // Same lock order as a bot switch, so exit never cuts one in half.
        let _pairing = self.pairing[RoleName::Bot.index()].lock().await;
        let mut inner = self.inner.lock().await;
        self.stop_stream(&mut inner).await;
        Self::stop_all(&mut inner).await;
        inner.generation += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CLIENT: &str = "abcdefghij0123456789";

    fn code(e: &Error) -> ErrorCode {
        e.code
    }

    #[test]
    fn config_follows_the_v1_rules() {
        let c = TwitchConfig::new(&format!("  {CLIENT} "), " QuantumBot ").unwrap();
        assert_eq!(c.client_id, CLIENT);
        assert_eq!(c.bot_login, "quantumbot", "trimmed and lowercased");

        for (client, bot, field) in [
            ("short", "bot", "clientId"),
            ("abcdefghij-123", "bot", "clientId"),
            (&"a".repeat(101), "bot", "clientId"),
            (CLIENT, "", "botLogin"),
            (CLIENT, "bot name", "botLogin"),
            (CLIENT, &"b".repeat(26), "botLogin"),
            (CLIENT, "0zzyt0", "botLogin"),
            (CLIENT, "0ZZYT0", "botLogin"),
        ] {
            let e = TwitchConfig::new(client, bot).unwrap_err();
            assert_eq!(code(&e), ErrorCode::InvalidArgument, "{client} / {bot}");
            assert_eq!(
                e.details,
                Some(json!({ "field": field })),
                "{client} / {bot}"
            );
        }
    }

    #[test]
    fn config_files_are_per_profile_and_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let demo = config_path(dir.path(), DataEnvironment::Demo);
        let prod = config_path(dir.path(), DataEnvironment::Production);
        assert_ne!(demo, prod);
        assert_eq!(load_config(&demo).unwrap(), None, "no file yet");

        let c = TwitchConfig::new(CLIENT, "quantumbot").unwrap();
        save_config(&demo, &c).unwrap();
        assert_eq!(load_config(&demo).unwrap(), Some(c.clone()));
        assert_eq!(
            load_config(&prod).unwrap(),
            None,
            "demo never feeds production"
        );
        assert!(
            !demo.with_extension("json.tmp").exists(),
            "no temp file left"
        );

        // Overwrite in place.
        let other = TwitchConfig::new(CLIENT, "otherbot").unwrap();
        save_config(&demo, &other).unwrap();
        assert_eq!(load_config(&demo).unwrap(), Some(other));
    }

    #[test]
    fn a_damaged_or_foreign_config_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = config_path(dir.path(), DataEnvironment::Demo);
        for bad in [
            "not json".to_owned(),
            json!({ "clientId": CLIENT }).to_string(),
            json!({ "clientId": CLIENT, "botLogin": "bot", "token": "x" }).to_string(),
            json!({ "clientId": CLIENT, "botLogin": "0zzyt0" }).to_string(),
            format!(
                "{{\"clientId\":\"{CLIENT}\",\"botLogin\":\"bot\"}}{}",
                " ".repeat(5000)
            ),
        ] {
            std::fs::write(&path, bad).unwrap();
            assert!(load_config(&path).is_err());
        }
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(load_config(&path).is_err(), "a directory is not a config");
    }

    #[test]
    fn errors_map_to_account_states() {
        let auth = |reason: &str| {
            Error::new(ErrorCode::InvalidStateTransition, "x")
                .with_details(json!({ "twitchAuth": reason }))
        };
        let status = |e| RoleStatus::from(&state_after_error(e));
        assert_eq!(status(auth("DISCONNECTED")).state, "disconnected");
        assert!(status(auth("DISCONNECTED")).error.is_none());
        for r in ["UNAUTHORIZED", "DENIED", "EXPIRED"] {
            let s = status(auth(r));
            assert_eq!(s.state, "disconnected", "{r}");
            assert!(s.error.is_some(), "{r}: the UI says why");
        }
        for r in ["NETWORK", "STORAGE", "INVALID_RESPONSE"] {
            assert_eq!(status(auth(r)).state, "unavailable", "{r}");
        }
        assert_eq!(status(Error::internal("closed")).state, "unavailable");
    }

    #[test]
    fn ipc_shapes_carry_no_secrets() {
        let poll = serde_json::to_value(PollDto::Pending { retry_in_ms: 5000 }).unwrap();
        assert_eq!(poll, json!({ "state": "pending", "retryInMs": 5000 }));
        let poll = serde_json::to_value(PollDto::Connected {
            login: "quantumbot".into(),
        })
        .unwrap();
        assert_eq!(poll, json!({ "state": "connected", "login": "quantumbot" }));

        let role =
            serde_json::to_value(RoleStatus::from(&RoleState::Connected("bot".into()))).unwrap();
        assert_eq!(role, json!({ "state": "connected", "login": "bot" }));
        let role: RoleName = serde_json::from_value(json!("broadcaster")).unwrap();
        assert_eq!(role, RoleName::Broadcaster);
        assert!(serde_json::from_value::<RoleName>(json!("Bot")).is_err());

        let activation = serde_json::to_value(ActivationDto {
            user_code: "ABCD-EFGH".into(),
            url: "https://www.twitch.tv/activate".into(),
            expires_in_ms: 1,
            poll_after_ms: 2,
        })
        .unwrap();
        let keys: Vec<_> = activation.as_object().unwrap().keys().cloned().collect();
        assert_eq!(keys, ["expiresInMs", "pollAfterMs", "url", "userCode"]);
    }

    #[test]
    fn chat_state_follows_the_service() {
        let mut s = ChatStatus::default();
        assert_eq!(chat_state(false, &s).state, "stopped");
        assert_eq!(chat_state(true, &s).state, "connecting");
        s.connected_as = Some("quantumbot".into());
        let c = chat_state(true, &s);
        assert_eq!(
            (c.state, c.connected_as.as_deref()),
            ("connected", Some("quantumbot"))
        );
        // A stopped service never reports a login, even a stale one.
        let c = chat_state(false, &s);
        assert_eq!((c.state, c.connected_as), ("stopped", None));
        s.last_disconnect = Some(DisconnectReason::AuthRejected);
        s.dropped_replies = 3;
        let v = serde_json::to_value(chat_state(false, &s)).unwrap();
        assert_eq!(
            v,
            json!({ "state": "stopped", "lastDisconnect": "authRejected",
                    "failedMessages": 0, "droppedReplies": 3 })
        );
    }

    #[tokio::test]
    async fn without_a_config_nothing_starts() {
        let dir = tempfile::tempdir().unwrap();
        let hub = TwitchHub::new(dir.path().to_path_buf(), DataEnvironment::Demo);
        hub.open().await;
        let s = hub.status().await;
        assert_eq!(s.channel, "0zzyt0");
        assert_eq!((s.client_id, s.bot_login), (None, None));
        assert_eq!(
            (s.broadcaster.state, s.bot.state),
            ("disconnected", "disconnected")
        );
        assert_eq!(s.chat.state, "stopped");

        for e in [
            hub.begin(RoleName::Bot).await.unwrap_err(),
            hub.poll(RoleName::Broadcaster)
                .await
                .map(|_| ())
                .unwrap_err(),
            hub.cancel(RoleName::Bot).await.map(|_| ()).unwrap_err(),
            hub.disconnect(RoleName::Bot).await.map(|_| ()).unwrap_err(),
        ] {
            assert_eq!(e.details, Some(json!({ "twitch": "NOT_CONFIGURED" })));
        }
        assert_eq!(
            hub.chat_stop().await.chat.state,
            "stopped",
            "stop is idempotent"
        );
        hub.shutdown().await;
    }

    #[tokio::test]
    async fn a_damaged_config_is_reported_and_replaced_by_configure() {
        let dir = tempfile::tempdir().unwrap();
        let path = config_path(dir.path(), DataEnvironment::Production);
        std::fs::write(&path, "{").unwrap();
        let hub = TwitchHub::new(dir.path().to_path_buf(), DataEnvironment::Production);
        hub.open().await;
        let s = hub.status().await;
        assert!(s.config_error.is_some());
        assert_eq!(s.client_id, None);

        // Invalid values change nothing.
        assert!(hub.configure(CLIENT, "0zzyt0").await.is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{");

        let s = hub.configure(CLIENT, "QuantumBot").await.unwrap();
        assert!(s.config_error.is_none());
        assert_eq!(s.bot_login.as_deref(), Some("quantumbot"));
        assert_eq!(
            load_config(&path).unwrap(),
            Some(TwitchConfig::new(CLIENT, "quantumbot").unwrap())
        );
        hub.shutdown().await;
    }

    /// Off Windows there is no credential store: the accounts read as
    /// unavailable with the auth service's own reason, never as connected,
    /// and the chat refuses to start.
    #[cfg(not(windows))]
    #[tokio::test]
    async fn without_a_credential_store_accounts_are_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let hub = TwitchHub::new(dir.path().to_path_buf(), DataEnvironment::Demo);
        hub.open().await;
        let s = hub.configure(CLIENT, "quantumbot").await.unwrap();
        for role in [&s.broadcaster, &s.bot] {
            assert_eq!(role.state, "unavailable");
            let e = role.error.as_ref().unwrap();
            assert_eq!(auth_reason(e), Some("STORAGE"));
        }
        let e = hub.begin(RoleName::Bot).await.unwrap_err();
        assert_eq!(auth_reason(&e), Some("STORAGE"));

        let db = suit_db::open_database(suit_db::OpenOptions::new(
            dir.path().join("suit.demo.sqlite"),
            DataEnvironment::Demo,
        ))
        .await
        .unwrap();
        let e = hub.chat_start(db.pool.clone()).await.unwrap_err();
        assert_eq!(auth_reason(&e), Some("STORAGE"));
        assert_eq!(hub.status().await.chat.state, "stopped");

        // Same values again: nothing is rewritten or reopened.
        let before = std::fs::metadata(config_path(dir.path(), DataEnvironment::Demo))
            .unwrap()
            .modified()
            .unwrap();
        hub.configure(CLIENT, "quantumbot").await.unwrap();
        let after = std::fs::metadata(config_path(dir.path(), DataEnvironment::Demo))
            .unwrap()
            .modified()
            .unwrap();
        assert_eq!(before, after);
        hub.shutdown().await;
    }
}

/// The hub against a fake auth service: ChatGPT's #94 review scenarios.
#[cfg(test)]
mod hub_tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex as StdMutex;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use suit_twitch::auth::SecretToken;

    const CLIENT: &str = "abcdefghij0123456789";

    fn auth_error(reason: &str) -> Error {
        Error::new(ErrorCode::InvalidStateTransition, reason)
            .with_details(json!({ "twitchAuth": reason }))
    }

    fn id(user_id: &str, login: &str) -> Identity {
        Identity {
            user_id: user_id.into(),
            login: login.into(),
        }
    }

    /// Stored identities stay pinned across reopen and config changes, as in
    /// the real vault (keyed by profile and client ID, not by bot login).
    #[derive(Default)]
    struct Vault {
        verified: [Option<Identity>; 2],
        pending: [bool; 2],
        /// Who the next poll connects, once the streamer approves.
        approves_as: [Option<Identity>; 2],
        polls: usize,
        shutdowns: usize,
        /// The pinned user ID per role. Disconnect keeps it, as the vault does.
        pins: [Option<String>; 2],
        disconnects: usize,
        switches: Vec<String>,
    }

    #[derive(Clone, Default)]
    struct Fake(Arc<StdMutex<Vault>>);

    impl Fake {
        fn with<T>(&self, f: impl FnOnce(&mut Vault) -> T) -> T {
            f(&mut self.0.lock().unwrap())
        }
    }

    fn ix(role: Role) -> usize {
        usize::from(role == Role::Bot)
    }

    impl TokenSource for Fake {
        // No real token exists: the IRC client reports NoToken and never dials.
        async fn bot_token(&self) -> Result<SecretToken> {
            Err(auth_error("NETWORK"))
        }
        async fn broadcaster_token(&self) -> Result<SecretToken> {
            Err(auth_error("NETWORK"))
        }
        async fn invalidate(&self, _rejected: SecretToken) -> Result<()> {
            Ok(())
        }
    }

    impl AuthService for Fake {
        async fn begin(&self, role: Role) -> Result<Activation> {
            self.with(|v| {
                let i = ix(role);
                if v.verified[i].is_some() || v.pending[i] {
                    return Err(auth_error("BUSY"));
                }
                v.pending[i] = true;
                Ok(Activation {
                    user_code: "ABCD-EFGH".into(),
                    url: "https://www.twitch.tv/activate".into(),
                    expires_in: Duration::from_secs(600),
                    poll_after: Duration::from_secs(5),
                })
            })
        }
        async fn poll(&self, role: Role) -> Result<Poll> {
            // Yield so overlapping callers really overlap.
            tokio::task::yield_now().await;
            self.with(|v| {
                let i = ix(role);
                v.polls += 1;
                if !v.pending[i] {
                    return Err(auth_error("DISCONNECTED"));
                }
                match v.approves_as[i].take() {
                    Some(identity) => {
                        v.pending[i] = false;
                        v.pins[i] = Some(identity.user_id.clone());
                        v.verified[i] = Some(identity.clone());
                        Ok(Poll::Connected(identity))
                    }
                    None => Ok(Poll::Wait(Duration::from_secs(5))),
                }
            })
        }
        async fn cancel(&self, role: Role) -> Result<()> {
            self.with(|v| v.pending[ix(role)] = false);
            Ok(())
        }
        async fn disconnect(&self, role: Role) -> Result<()> {
            // Network latency: lets a concurrent call run in between.
            tokio::task::yield_now().await;
            self.with(|v| {
                v.disconnects += 1;
                v.verified[ix(role)] = None;
            });
            Ok(())
        }
        async fn shutdown(&self) -> Result<()> {
            self.with(|v| v.shutdowns += 1);
            Ok(())
        }
        async fn identity(&self, role: Role) -> Result<Identity> {
            self.with(|v| {
                let i = ix(role);
                if let Some(id) = &v.verified[i] {
                    v.pins[i] = Some(id.user_id.clone());
                }
                v.verified[i].clone()
            })
            .ok_or_else(|| auth_error("DISCONNECTED"))
        }
        async fn begin_bot_switch(&self, login: &str) -> Result<Activation> {
            self.with(|v| v.switches.push(login.to_owned()));
            if self.with(|v| v.pins[1].is_none()) {
                return Err(auth_error("INVALID_CONFIGURATION"));
            }
            self.begin(Role::Bot).await
        }
    }

    struct Setup {
        hub: TwitchHub<Fake>,
        fake: Fake,
        opens: Arc<AtomicUsize>,
        fail_open: Arc<StdMutex<bool>>,
        dir: tempfile::TempDir,
    }

    fn setup() -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake::default();
        let opens = Arc::new(AtomicUsize::new(0));
        let fail_open = Arc::new(StdMutex::new(false));
        let opener: Opener<Fake> = {
            let (fake, opens, fail_open) = (fake.clone(), opens.clone(), fail_open.clone());
            Arc::new(move |_config, _env| {
                let (fake, opens, fail) = (fake.clone(), opens.clone(), *fail_open.lock().unwrap());
                Box::pin(async move {
                    opens.fetch_add(1, Ordering::SeqCst);
                    if fail {
                        Err(auth_error("STORAGE"))
                    } else {
                        Ok(fake)
                    }
                })
            })
        };
        let hub = TwitchHub::with_opener(dir.path().to_path_buf(), DataEnvironment::Demo, opener);
        Setup {
            hub,
            fake,
            opens,
            fail_open,
            dir,
        }
    }

    /// Waits for the background probe to settle both roles.
    async fn settled(hub: &TwitchHub<Fake>) -> TwitchStatus {
        for _ in 0..200 {
            let s = hub.status().await;
            if s.bot.state != "checking" && s.broadcaster.state != "checking" {
                return s;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("probe did not settle");
    }

    async fn pool(dir: &Path) -> SqlitePool {
        suit_db::open_database(suit_db::OpenOptions::new(
            dir.join("suit.demo.sqlite"),
            DataEnvironment::Demo,
        ))
        .await
        .unwrap()
        .pool
    }

    fn twitch_code(e: &Error) -> Option<&str> {
        e.details.as_ref()?.get("twitch")?.as_str()
    }

    /// Finding 1: changing `botLogin` keeps the pinned old bot connected. The
    /// status flags it and the chat refuses to start as the wrong account.
    #[tokio::test]
    async fn a_connected_bot_that_is_not_the_configured_one_blocks_the_chat() {
        let t = setup();
        t.fake.with(|v| {
            v.verified[1] = Some(id("11", "oldbot"));
            v.verified[0] = Some(id("10", "0zzyt0"));
        });
        t.hub.configure(CLIENT, "oldbot").await.unwrap();
        let s = settled(&t.hub).await;
        assert_eq!(
            (s.bot.state, s.bot.login.as_deref()),
            ("connected", Some("oldbot"))
        );
        assert!(s.bot.error.is_none() && s.broadcaster.error.is_none());

        t.hub.configure(CLIENT, "otherbot").await.unwrap();
        let s = settled(&t.hub).await;
        assert_eq!(s.bot_login.as_deref(), Some("otherbot"));
        assert_eq!(
            (s.bot.state, s.bot.login.as_deref()),
            ("connected", Some("oldbot"))
        );
        let e = s.bot.error.expect("the mismatch is shown");
        assert_eq!(twitch_code(&e), Some("BOT_MISMATCH"));
        assert_eq!(
            e.details.unwrap(),
            json!({ "twitch": "BOT_MISMATCH", "expected": "otherbot", "actual": "oldbot" })
        );

        let pool = pool(t.dir.path()).await;
        let e = t.hub.chat_start(pool.clone()).await.unwrap_err();
        assert_eq!(twitch_code(&e), Some("BOT_MISMATCH"));
        assert_eq!(t.hub.status().await.chat.state, "stopped");

        // The streamer reconciles explicitly: the config names the real bot again.
        t.hub.configure(CLIENT, "oldbot").await.unwrap();
        settled(&t.hub).await;
        let s = t.hub.chat_start(pool).await.unwrap();
        assert_ne!(s.chat.state, "stopped");
        assert_eq!(t.hub.chat_stop().await.chat.state, "stopped");
        t.hub.shutdown().await;
    }

    /// A broadcaster pinned under another login (a renamed channel) is flagged too.
    #[tokio::test]
    async fn a_broadcaster_under_another_login_is_flagged() {
        let t = setup();
        t.fake.with(|v| v.verified[0] = Some(id("10", "renamed")));
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        let s = settled(&t.hub).await;
        assert_eq!(s.broadcaster.state, "connected");
        let e = s.broadcaster.error.unwrap();
        assert_eq!(twitch_code(&e), Some("BROADCASTER_MISMATCH"));
    }

    /// Finding 2: a failed save leaves the running service and its state alone.
    #[tokio::test]
    async fn a_failed_save_changes_nothing() {
        let t = setup();
        t.fake.with(|v| v.verified[1] = Some(id("11", "oldbot")));
        t.hub.configure(CLIENT, "oldbot").await.unwrap();
        settled(&t.hub).await;
        let path = config_path(t.dir.path(), DataEnvironment::Demo);
        std::fs::create_dir(path.with_extension("json.tmp")).unwrap();

        assert!(t.hub.configure(CLIENT, "otherbot").await.is_err());
        let s = t.hub.status().await;
        assert_eq!(s.bot_login.as_deref(), Some("oldbot"));
        assert_eq!(
            (s.bot.state, s.bot.login.as_deref()),
            ("connected", Some("oldbot"))
        );
        assert_eq!(
            t.fake.with(|v| v.shutdowns),
            0,
            "the service was not stopped"
        );
        assert_eq!(t.opens.load(Ordering::SeqCst), 1);
        // The service still answers.
        t.hub.begin(RoleName::Broadcaster).await.unwrap();
        assert_eq!(
            load_config(&path).unwrap().unwrap().bot_login,
            "oldbot",
            "the file is untouched"
        );
        t.hub.shutdown().await;
    }

    /// Finding 2, second half: the same values reopen a service that is not running.
    #[tokio::test]
    async fn the_same_config_reopens_a_missing_service() {
        let t = setup();
        *t.fail_open.lock().unwrap() = true;
        let s = t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        assert_eq!(s.bot.state, "unavailable");
        *t.fail_open.lock().unwrap() = false;

        t.fake
            .with(|v| v.verified[1] = Some(id("11", "quantumbot")));
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        let s = settled(&t.hub).await;
        assert_eq!(s.bot.state, "connected");
        assert_eq!(t.opens.load(Ordering::SeqCst), 2);

        // Once running, the same values change nothing.
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        assert_eq!(t.opens.load(Ordering::SeqCst), 2);
        assert_eq!(t.fake.with(|v| v.shutdowns), 0);
        t.hub.shutdown().await;
    }

    /// Finding 3: a poll for an account that is not pairing is refused and
    /// never reaches the auth service or changes the state.
    #[tokio::test]
    async fn a_late_poll_never_disconnects_a_connected_account() {
        let t = setup();
        t.fake
            .with(|v| v.verified[1] = Some(id("11", "quantumbot")));
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        settled(&t.hub).await;

        let e = t.hub.poll(RoleName::Bot).await.unwrap_err();
        assert_eq!(twitch_code(&e), Some("NOT_PAIRING"));
        assert_eq!(t.hub.status().await.bot.state, "connected");
        assert_eq!(t.fake.with(|v| v.polls), 0);
        t.hub.shutdown().await;
    }

    /// Finding 3: a duplicate poll after a successful pairing, and two
    /// overlapping polls, leave the account connected.
    #[tokio::test]
    async fn duplicate_and_overlapping_polls_after_pairing_keep_it_connected() {
        let t = setup();
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        assert_eq!(settled(&t.hub).await.broadcaster.state, "disconnected");

        t.hub.begin(RoleName::Broadcaster).await.unwrap();
        assert_eq!(t.hub.status().await.broadcaster.state, "pending");
        assert_eq!(
            t.hub.poll(RoleName::Broadcaster).await.unwrap(),
            PollDto::Pending { retry_in_ms: 5000 }
        );

        t.fake.with(|v| v.approves_as[0] = Some(id("10", "0zzyt0")));
        let (a, b) = tokio::join!(
            t.hub.poll(RoleName::Broadcaster),
            t.hub.poll(RoleName::Broadcaster)
        );
        let connected = PollDto::Connected {
            login: "0zzyt0".into(),
        };
        let results = [a, b];
        assert_eq!(
            results
                .iter()
                .filter(|r| r.as_ref().ok() == Some(&connected))
                .count(),
            1,
            "exactly one poll completes the attempt"
        );
        for r in &results {
            if let Err(e) = r {
                assert_eq!(twitch_code(e), Some("NOT_PAIRING"));
            }
        }
        let s = t.hub.status().await;
        assert_eq!(
            (s.broadcaster.state, s.broadcaster.login.as_deref()),
            ("connected", Some("0zzyt0"))
        );

        // A duplicate poll later on.
        assert!(t.hub.poll(RoleName::Broadcaster).await.is_err());
        assert_eq!(t.hub.status().await.broadcaster.state, "connected");
        assert_eq!(t.fake.with(|v| v.polls), 2, "late polls never reach Twitch");
        t.hub.shutdown().await;
    }

    /// Offline until the stream state says otherwise (owner decision: QC and
    /// redemptions only while live).
    #[tokio::test]
    async fn the_stream_reads_offline_until_told_otherwise() {
        let t = setup();
        assert!(!t.hub.status().await.live);
        t.hub.set_live(Some(1));
        assert!(t.hub.status().await.live);
        assert_eq!(
            serde_json::to_value(t.hub.status().await).unwrap()["live"],
            json!(true)
        );
        t.hub.set_live(None);
        assert!(!t.hub.status().await.live);
    }

    /// ChatGPT's #97 recheck: a stale observation never outlives the
    /// account or the app session it was made for.
    #[tokio::test]
    async fn shutdown_and_a_new_configuration_close_the_live_window() {
        let t = setup();
        t.hub.set_live(Some(1));
        t.hub.shutdown().await;
        assert!(!t.hub.status().await.live, "shutdown closes live");

        let t = setup();
        t.hub.configure(CLIENT, "botone").await.unwrap();
        t.hub.set_live(Some(1));
        t.hub.configure(CLIENT, "botone").await.unwrap();
        assert!(t.hub.status().await.live, "an unchanged save keeps live");
        t.hub
            .configure("zyxwvutsrq9876543210", "botone")
            .await
            .unwrap();
        assert!(!t.hub.status().await.live, "a new app closes live");
        t.hub.set_live(Some(2));
        t.hub
            .configure("zyxwvutsrq9876543210", "bottwo")
            .await
            .unwrap();
        assert!(!t.hub.status().await.live, "a new bot closes live");
        t.hub.shutdown().await;
    }

    #[test]
    fn earning_settings_cross_ipc_in_camel_case_and_strictly() {
        let s: suit_economy::EarningSettings = serde_json::from_value(json!({
            "qcPerMinute": 10, "intervalMinutes": 5, "qcPerBit": 1,
            "qcPerGiftSub": 200, "qcPerTicket": 1000
        }))
        .unwrap();
        assert_eq!(s.qc_per_ticket, 1000);
        assert!(
            serde_json::from_value::<suit_economy::EarningSettings>(json!({
                "qcPerMinute": 10, "intervalMinutes": 5, "qcPerBit": 1,
                "qcPerGiftSub": 200, "qcPerTicket": 1000, "extra": 1
            }))
            .is_err()
        );
        assert!(
            serde_json::from_value::<suit_economy::EarningSettings>(json!({
                "qcPerMinute": 10.5, "intervalMinutes": 5, "qcPerBit": 1,
                "qcPerGiftSub": 200, "qcPerTicket": 1000
            }))
            .is_err(),
            "fractions are refused"
        );
    }

    /// SQP-006c: nothing happens without the streamer's confirmation or
    /// with an invalid login.
    #[tokio::test]
    async fn a_bot_switch_needs_confirmation_and_a_valid_login() {
        let t = setup();
        t.fake.with(|v| v.verified[1] = Some(id("11", "oldbot")));
        t.hub.configure(CLIENT, "oldbot").await.unwrap();
        settled(&t.hub).await;
        let e = t.hub.switch_bot("newbot", false).await.unwrap_err();
        assert_eq!(twitch_code(&e), Some("CONFIRMATION_REQUIRED"));
        for bad in ["0zzyt0", "bad login", ""] {
            let e = t.hub.switch_bot(bad, true).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgument, "{bad}");
        }
        assert_eq!(t.fake.with(|v| (v.disconnects, v.switches.len())), (0, 0));
        let s = t.hub.status().await;
        assert_eq!(
            (s.bot.state, s.bot_login.as_deref()),
            ("connected", Some("oldbot"))
        );
        t.hub.shutdown().await;
    }

    /// SQP-006c: stop chat, disconnect, save the new login and reopen, then
    /// switch; the new bot connects and the chat starts as it.
    #[tokio::test]
    async fn a_confirmed_bot_switch_replaces_the_bot() {
        let t = setup();
        t.fake.with(|v| v.verified[1] = Some(id("11", "oldbot")));
        t.hub.configure(CLIENT, "oldbot").await.unwrap();
        settled(&t.hub).await;
        let pool = pool(t.dir.path()).await;
        t.hub.chat_start(pool.clone()).await.unwrap();

        let act = t.hub.switch_bot("NewBot", true).await.unwrap();
        assert_eq!(act.user_code, "ABCD-EFGH");
        let s = t.hub.status().await;
        assert_eq!(s.chat.state, "stopped", "the chat stops first");
        assert_eq!(s.bot_login.as_deref(), Some("newbot"));
        assert_eq!(s.bot.state, "pending");
        assert_eq!(t.fake.with(|v| v.disconnects), 1);
        assert_eq!(t.fake.with(|v| v.switches.clone()), ["newbot"]);
        assert_eq!(
            t.opens.load(Ordering::SeqCst),
            2,
            "reopened with the new login"
        );
        assert_eq!(
            load_config(&config_path(t.dir.path(), DataEnvironment::Demo))
                .unwrap()
                .unwrap()
                .bot_login,
            "newbot"
        );

        t.fake.with(|v| v.approves_as[1] = Some(id("12", "newbot")));
        assert_eq!(
            t.hub.poll(RoleName::Bot).await.unwrap(),
            PollDto::Connected {
                login: "newbot".into()
            }
        );
        let s = t.hub.status().await;
        assert_eq!(
            (s.bot.state, s.bot.login.as_deref()),
            ("connected", Some("newbot"))
        );
        assert!(s.bot.error.is_none());
        t.hub.chat_start(pool).await.unwrap();
        t.hub.shutdown().await;
    }

    /// SQP-006c resolves a BOT_MISMATCH without reopening: the config already
    /// names the intended bot.
    #[tokio::test]
    async fn a_switch_to_the_configured_login_resolves_a_mismatch() {
        let t = setup();
        t.fake.with(|v| v.verified[1] = Some(id("11", "oldbot")));
        t.hub.configure(CLIENT, "otherbot").await.unwrap();
        let s = settled(&t.hub).await;
        assert_eq!(twitch_code(&s.bot.error.unwrap()), Some("BOT_MISMATCH"));

        t.hub.switch_bot("otherbot", true).await.unwrap();
        assert_eq!(
            t.opens.load(Ordering::SeqCst),
            1,
            "no reopen for the same login"
        );
        assert_eq!(t.fake.with(|v| v.switches.clone()), ["otherbot"]);

        // Cancelled: the old bot stays offline, its pin intact.
        let s = t.hub.cancel(RoleName::Bot).await.unwrap();
        assert_eq!(s.bot.state, "disconnected");
        assert_eq!(t.fake.with(|v| v.pins[1].clone()), Some("11".into()));
        t.hub.shutdown().await;
    }

    /// The same login (an account replaced under the same name) does not
    /// reopen auth, so the switch itself must stop the running chat before
    /// the bot's tokens are revoked.
    #[tokio::test]
    async fn a_switch_under_the_same_login_stops_the_running_chat() {
        let t = setup();
        t.fake
            .with(|v| v.verified[1] = Some(id("11", "quantumbot")));
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        settled(&t.hub).await;
        let pool = pool(t.dir.path()).await;
        assert_ne!(t.hub.chat_start(pool).await.unwrap().chat.state, "stopped");

        t.hub.switch_bot("quantumbot", true).await.unwrap();
        let s = t.hub.status().await;
        assert_eq!(t.opens.load(Ordering::SeqCst), 1, "no reopen");
        assert_eq!((s.chat.state, s.bot.state), ("stopped", "pending"));
        t.hub.shutdown().await;
    }

    /// ChatGPT's #98 review: a configure racing a switch must not be
    /// overwritten by the switch's older client ID.
    #[tokio::test]
    async fn a_switch_never_overwrites_a_newer_configuration() {
        let t = setup();
        t.fake.with(|v| v.verified[1] = Some(id("11", "oldbot")));
        t.hub.configure(CLIENT, "oldbot").await.unwrap();
        settled(&t.hub).await;
        let other = "zyxwvutsrq9876543210";
        let (switched, configured) = tokio::join!(
            biased;
            t.hub.switch_bot("nextbot", true),
            t.hub.configure(other, "anotherbot"),
        );
        switched.unwrap();
        configured.unwrap();
        let s = t.hub.status().await;
        assert_eq!(
            (s.client_id.as_deref(), s.bot_login.as_deref()),
            (Some(other), Some("anotherbot")),
            "the later configure wins"
        );
        let saved = load_config(&config_path(t.dir.path(), DataEnvironment::Demo))
            .unwrap()
            .unwrap();
        assert_eq!(
            (saved.client_id.as_str(), saved.bot_login.as_str()),
            (other, "anotherbot")
        );
        t.hub.shutdown().await;
    }

    /// ChatGPT's #98 review: a chat start racing a same-login switch must
    /// not start on the bot being disconnected.
    #[tokio::test]
    async fn a_chat_start_waits_for_a_switch_in_progress() {
        let t = setup();
        t.fake
            .with(|v| v.verified[1] = Some(id("11", "quantumbot")));
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        settled(&t.hub).await;
        let pool = pool(t.dir.path()).await;
        let (switched, started) = tokio::join!(
            biased;
            t.hub.switch_bot("quantumbot", true),
            t.hub.chat_start(pool),
        );
        switched.unwrap();
        let e = started.unwrap_err();
        assert_eq!(twitch_code(&e), Some("BOT_NOT_CONNECTED"));
        let s = t.hub.status().await;
        assert_eq!((s.chat.state, s.bot.state), ("stopped", "pending"));
        t.hub.shutdown().await;
    }

    /// Without a previously paired bot there is nothing to switch from: the
    /// auth service's error comes back and the UI uses ordinary pairing.
    #[tokio::test]
    async fn a_switch_without_a_previous_bot_is_refused() {
        let t = setup();
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        settled(&t.hub).await;
        let e = t.hub.switch_bot("quantumbot", true).await.unwrap_err();
        assert_eq!(auth_reason(&e), Some("INVALID_CONFIGURATION"));
        assert_eq!(t.hub.status().await.bot.state, "disconnected");
        t.hub.begin(RoleName::Bot).await.unwrap();
        t.hub.shutdown().await;
    }

    #[tokio::test]
    async fn cancel_and_disconnect_update_the_state() {
        let t = setup();
        t.fake
            .with(|v| v.verified[1] = Some(id("11", "quantumbot")));
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        settled(&t.hub).await;

        t.hub.begin(RoleName::Broadcaster).await.unwrap();
        let s = t.hub.cancel(RoleName::Broadcaster).await.unwrap();
        assert_eq!(s.broadcaster.state, "disconnected");
        assert!(t.hub.poll(RoleName::Broadcaster).await.is_err());

        let pool = pool(t.dir.path()).await;
        t.hub.chat_start(pool).await.unwrap();
        let s = t.hub.disconnect(RoleName::Bot).await.unwrap();
        assert_eq!((s.bot.state, s.chat.state), ("disconnected", "stopped"));
        t.hub.shutdown().await;
        assert_eq!(t.fake.with(|v| v.shutdowns), 1);
    }

    /// A controllable stream watcher: each run records its sink, then waits
    /// for its stop (or fails at once after opening the gate, if `fail`).
    #[derive(Clone, Default)]
    struct Watch {
        /// Each run's sink, and whether that run failed.
        runs: Arc<StdMutex<Vec<(LiveSink, bool)>>>,
        stopped: Arc<AtomicUsize>,
        fail: Arc<StdMutex<bool>>,
    }

    impl Watch {
        fn watcher(&self) -> Watcher<Fake> {
            let w = self.clone();
            Arc::new(move |args: WatchArgs<Fake>| {
                let w = w.clone();
                Box::pin(async move {
                    let fail = *w.fail.lock().unwrap();
                    w.runs.lock().unwrap().push((args.sink.clone(), fail));
                    if fail {
                        args.sink.publish(&live_at(5));
                        return Err(Error::internal("lost"));
                    }
                    let mut stop = args.stop;
                    let _ = stop.wait_for(|b| *b).await;
                    w.stopped.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                })
            })
        }

        async fn run(&self, n: usize) -> LiveSink {
            for _ in 0..400 {
                if let Some((sink, _)) = self.runs.lock().unwrap().get(n - 1) {
                    return sink.clone();
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            panic!("watcher run {n} did not start");
        }

        async fn healthy_run(&self) -> LiveSink {
            for _ in 0..400 {
                let found = self.runs.lock().unwrap().iter().find(|r| !r.1).cloned();
                if let Some((sink, _)) = found {
                    return sink;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            panic!("no healthy watcher run");
        }

        fn runs(&self) -> usize {
            self.runs.lock().unwrap().len()
        }
    }

    fn live_at(verified_at: suit_core::Millis) -> StreamState {
        StreamState::Live {
            id: "1".into(),
            started_at: 1,
            verified_at,
        }
    }

    /// A hub with both accounts connected and a fake stream watcher.
    async fn watching() -> (Setup, Watch) {
        let mut t = setup();
        let w = Watch::default();
        t.hub = t.hub.with_watcher(w.watcher());
        t.hub.watch_retry = Duration::from_millis(20);
        t.fake.with(|v| {
            v.verified[0] = Some(id("10", CHANNEL));
            v.verified[1] = Some(id("11", "quantumbot"));
        });
        t.hub.configure(CLIENT, "quantumbot").await.unwrap();
        settled(&t.hub).await;
        (t, w)
    }

    /// SQP-007c: while the chat runs, the verified stream state drives the
    /// live gate; stopping the chat stops and awaits the watcher, and its
    /// sink can never reopen the gate afterwards.
    #[tokio::test]
    async fn the_stream_watcher_drives_live_while_the_chat_runs() {
        let (t, w) = watching().await;
        assert_eq!(w.runs(), 0, "nothing is watched before the chat starts");
        let pool = pool(t.dir.path()).await;
        t.hub.chat_start(pool.clone()).await.unwrap();
        let sink = w.run(1).await;
        assert!(!t.hub.status().await.live, "unknown until verified");

        sink.publish(&live_at(100));
        assert!(t.hub.status().await.live);
        let first = t.hub.live.current().generation();
        sink.publish(&StreamState::Offline);
        assert!(!t.hub.status().await.live);
        sink.publish(&live_at(200));
        assert!(t.hub.status().await.live);
        assert_ne!(
            t.hub.live.current().generation(),
            first,
            "a new observation"
        );
        sink.publish(&StreamState::Unknown);
        assert!(!t.hub.status().await.live, "unknown closes too");
        sink.publish(&live_at(300));

        // A second start while running changes nothing.
        t.hub.chat_start(pool.clone()).await.unwrap();
        assert_eq!(w.runs(), 1);

        t.hub.chat_stop().await;
        assert!(!t.hub.status().await.live);
        assert_eq!(w.stopped.load(Ordering::SeqCst), 1, "stopped and awaited");
        sink.publish(&live_at(400));
        assert!(
            !t.hub.status().await.live,
            "a stopped watcher cannot reopen"
        );

        // A restart gets a fresh watcher; the old sink stays dead.
        t.hub.chat_start(pool).await.unwrap();
        let fresh = w.run(2).await;
        sink.publish(&live_at(500));
        assert!(!t.hub.status().await.live);
        fresh.publish(&live_at(600));
        assert!(t.hub.status().await.live);
        t.hub.shutdown().await;
        assert!(!t.hub.status().await.live);
        assert_eq!(w.stopped.load(Ordering::SeqCst), 2);
        fresh.publish(&live_at(700));
        assert!(!t.hub.status().await.live, "nothing reopens after shutdown");
    }

    /// A failed watcher closes the gate and runs again after a pause.
    #[tokio::test]
    async fn a_failed_watcher_closes_live_and_runs_again() {
        let (t, w) = watching().await;
        *w.fail.lock().unwrap() = true;
        t.hub.chat_start(pool(t.dir.path()).await).await.unwrap();
        w.run(2).await;
        assert!(!t.hub.status().await.live, "each failure closes the gate");
        *w.fail.lock().unwrap() = false;
        let sink = w.healthy_run().await;
        sink.publish(&live_at(100));
        assert!(t.hub.status().await.live);
        t.hub.chat_stop().await;
        let runs = w.runs();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(w.runs(), runs, "no retries after a stop");
        t.hub.shutdown().await;
    }

    /// A stop during the pause after a failure ends the watcher at once.
    #[tokio::test]
    async fn a_stop_during_the_retry_pause_ends_the_watcher() {
        let (mut t, w) = watching().await;
        t.hub.watch_retry = Duration::from_secs(30);
        *w.fail.lock().unwrap() = true;
        t.hub.chat_start(pool(t.dir.path()).await).await.unwrap();
        w.run(1).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
        let started = std::time::Instant::now();
        t.hub.chat_stop().await;
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "not after the pause"
        );
        assert_eq!(w.runs(), 1, "no run after the stop");
        assert!(!t.hub.status().await.live);
        t.hub.shutdown().await;
    }

    /// A broadcaster that pairs while the chat runs is watched at once, not
    /// after the failed watcher's retry pause (Gemini's #106 note).
    #[tokio::test]
    async fn a_broadcaster_paired_during_the_retry_pause_is_watched_at_once() {
        let (mut t, w) = watching().await;
        t.hub.watch_retry = Duration::from_secs(30);
        *w.fail.lock().unwrap() = true;
        t.hub.chat_start(pool(t.dir.path()).await).await.unwrap();
        w.run(1).await;
        *w.fail.lock().unwrap() = false;
        // The broadcaster was not paired yet: it pairs now.
        t.fake.with(|v| {
            v.verified[0] = None;
            v.approves_as[0] = Some(id("10", CHANNEL));
        });
        t.hub.begin(RoleName::Broadcaster).await.unwrap();
        t.hub.poll(RoleName::Broadcaster).await.unwrap();
        let sink = tokio::time::timeout(Duration::from_secs(1), w.healthy_run())
            .await
            .expect("watched without waiting for the pause");
        sink.publish(&live_at(100));
        assert!(t.hub.status().await.live);
        t.hub.shutdown().await;
    }

    /// Another app or bot, or a disconnected broadcaster: the old watcher
    /// stops and its observation never carries over.
    #[tokio::test]
    async fn a_new_configuration_or_broadcaster_disconnect_stops_the_watcher() {
        let (t, w) = watching().await;
        let pool = pool(t.dir.path()).await;
        t.hub.chat_start(pool.clone()).await.unwrap();
        let old = w.run(1).await;
        old.publish(&live_at(100));
        t.hub
            .configure("zyxwvutsrq9876543210", "quantumbot")
            .await
            .unwrap();
        assert!(!t.hub.status().await.live);
        assert_eq!(w.stopped.load(Ordering::SeqCst), 1);
        old.publish(&live_at(200));
        assert!(!t.hub.status().await.live);

        settled(&t.hub).await;
        t.hub.chat_start(pool).await.unwrap();
        let next = w.run(2).await;
        next.publish(&live_at(300));
        assert!(t.hub.status().await.live);
        t.hub.disconnect(RoleName::Broadcaster).await.unwrap();
        assert!(!t.hub.status().await.live);
        assert_eq!(w.stopped.load(Ordering::SeqCst), 2);
        next.publish(&live_at(400));
        assert!(!t.hub.status().await.live);
        assert_ne!(
            t.hub.status().await.chat.state,
            "stopped",
            "the chat keeps running"
        );
        t.hub.shutdown().await;
    }

    /// Stream notices stay informational; monetization events settle real QC
    /// (bits, gift subs, own subs/resubs) and Hype Trains feed the presence ×2 tracker.
    #[tokio::test]
    async fn host_effects_settle_monetization_and_track_hype_train() {
        let gate = Arc::new(suit_commands::LiveGate::new());
        let sink = LiveSink {
            gate: gate.clone(),
            epoch: Arc::new(std::sync::Mutex::new(0)),
            telemetry: Arc::new(std::sync::Mutex::new(WatcherTelemetry::default())),
            mine: 0,
        };
        let roster_now = Arc::new(tokio::sync::Notify::new());
        let overlay = suit_overlay::OverlayHub::new();
        let (_, mut alerts) = overlay.subscribe(suit_overlay::View::Alerts);
        let hype = HypeTracker::default();
        let mut fx = HostEffects {
            sink,
            roster_now: roster_now.clone(),
            alerts: AlertPublisher::new(overlay),
            discord: None,
            hype: hype.clone(),
            broadcaster_id: "999".into(),
            bot_login: "suit_bot".into(),
        };
        // A fresh EventSub connection asks for a roster reconciliation.
        fx.connected();
        tokio::time::timeout(Duration::from_secs(1), roster_now.notified())
            .await
            .expect("connected wakes the roster keeper");
        let db = pool(tempfile::tempdir().unwrap().path()).await;
        let mut conn = db.acquire().await.unwrap();
        let ev = |id: &str, payload| Ingress {
            event_id: id.into(),
            kind: "k".into(),
            twitch_user_id: None,
            sent_at: 2_000,
            received_at: 2_000,
            payload,
        };
        let online = ev(
            "e-online",
            Event::StreamOnline {
                id: "1".into(),
                started_at: 1,
            },
        );
        assert_eq!(
            fx.apply(&mut conn, &online).await.unwrap(),
            Outcome::Ignored
        );
        assert!(!gate.current().is_open(), "a notice is not a verification");
        let offline = ev("e-offline", Event::StreamOffline);
        assert_eq!(
            fx.apply(&mut conn, &offline).await.unwrap(),
            Outcome::Ignored
        );
        // Anonymous cheer earns 0 QC (Ignored) but still alerts OBS anonymously (SQP-036).
        let anon_cheer = ev(
            "e",
            Event::Cheer {
                sender: None,
                bits: 100,
            },
        );
        assert_eq!(
            fx.apply(&mut conn, &anon_cheer).await.unwrap(),
            Outcome::Ignored
        );
        fx.committed(&anon_cheer, Outcome::Ignored);
        let alert = alerts
            .try_recv()
            .expect("the cheer reached the alerts page");
        assert_eq!(alert.cue.as_deref(), Some("alert:e"));
        assert_eq!(alert.payload["items"][0]["kind"], "bits");
        assert_eq!(
            alert.payload["items"][0]["displayName"],
            serde_json::Value::Null
        );

        // Follower cheer (150 bits @ 1 QC/bit = 150 QC) + 5-gift bundle (1200 QC) = 1350 QC.
        let viewer_id = suit_economy::upsert_viewer(
            &mut conn,
            &suit_economy::ViewerInput {
                twitch_user_id: "5001",
                login: "ace_pilot",
                display_name: "AcePilot",
                is_follower: Some(true),
            },
            1_000,
        )
        .await
        .unwrap();
        let user = suit_twitch::User {
            id: "5001".into(),
            login: "ace_pilot".into(),
            display_name: "AcePilot".into(),
        };
        let cheer = ev(
            "e-cheer-1",
            Event::Cheer {
                sender: Some(user.clone()),
                bits: 150,
            },
        );
        assert_eq!(fx.apply(&mut conn, &cheer).await.unwrap(), Outcome::Applied);
        let gift = ev(
            "e-gift-1",
            Event::Gift {
                giver: Some(user),
                tier: suit_twitch::Tier::One,
                count: 5,
            },
        );
        assert_eq!(fx.apply(&mut conn, &gift).await.unwrap(), Outcome::Applied);
        assert_eq!(
            suit_economy::balances(&mut conn, viewer_id)
                .await
                .unwrap()
                .qc,
            1_350
        );

        // Hype Train event is applied and activates the shared presence tracker until Offline.
        let ht = ev(
            "e-ht-1",
            Event::HypeTrain {
                phase: eventsub::Phase::Begin,
                id: "ht-42".into(),
                level: 2,
                total: 500,
                started_at: 300_000,
                until: 600_000,
            },
        );
        assert_eq!(fx.apply(&mut conn, &ht).await.unwrap(), Outcome::Applied);
        fx.committed(&ht, Outcome::Applied);
        assert!(hype.active_for(300_000, 600_000));

        fx.stream_state(live_at(10));
        assert!(gate.current().is_open());
        fx.stream_state(StreamState::Offline);
        assert!(!gate.current().is_open());
        assert!(!hype.active_for(300_000, 600_000));
    }

    /// `TwitchStatus.stream` distinguishes stopped, checking, error, offline and
    /// live, and preserves degraded EventSub topics and roster errors (`SQP-071`).
    #[tokio::test]
    async fn watcher_status_distinguishes_checking_error_offline_degraded_and_live() {
        let (mut t, w) = watching().await;
        t.hub.watch_retry = Duration::from_secs(30);
        assert_eq!(t.hub.status().await.stream.state, "stopped");
        assert_eq!(t.hub.status().await.stream.eventsub, "disconnected");

        *w.fail.lock().unwrap() = true;
        t.hub.chat_start(pool(t.dir.path()).await).await.unwrap();
        w.run(1).await;
        // Give the failed watcher loop a moment to publish the error before its retry pause.
        tokio::time::sleep(Duration::from_millis(30)).await;
        let errored = t.hub.status().await;
        assert!(!errored.live);
        assert_eq!(errored.stream.state, "error");
        assert!(errored.stream.error.is_some());

        // Now run a healthy watcher and verify checking -> offline -> degraded live -> roster error.
        t.hub.chat_stop().await;
        *w.fail.lock().unwrap() = false;
        t.hub.chat_start(pool(t.dir.path()).await).await.unwrap();
        let sink = w.healthy_run().await;
        assert_eq!(t.hub.status().await.stream.state, "checking");

        sink.publish(&StreamState::Offline);
        let off = t.hub.status().await;
        assert!(!off.live);
        assert_eq!(off.stream.state, "offline");
        assert!(off.stream.error.is_none());

        sink.publish_health(&WatcherHealth {
            eventsub: EventSubLink::Degraded,
            failed_topics: vec![suit_twitch::eventsub::TopicFailure {
                topic: "channel.hype_train.begin",
                status: Some(403),
                code: ErrorCode::Internal,
                reason: None,
            }],
            last_error: None,
        });
        sink.publish(&live_at(500));
        sink.set_roster_error(Some(Error::internal("followers failed")));
        let live_status = t.hub.status().await;
        assert!(live_status.live);
        assert_eq!(live_status.stream.state, "live");
        assert_eq!(live_status.stream.eventsub, "degraded");
        assert_eq!(live_status.stream.failed_topics.len(), 1);
        assert_eq!(
            live_status.stream.failed_topics[0].topic,
            "channel.hype_train.begin"
        );
        assert_eq!(live_status.stream.failed_topics[0].status, Some(403));
        assert!(live_status.stream.roster_error.is_some());

        sink.set_roster_error(None);
        assert!(t.hub.status().await.stream.roster_error.is_none());
        t.hub.shutdown().await;
    }

    /// End-to-end verification of Aaron's amendment (`8004034506` / `SQP-071`):
    /// - During transient offline grace (gate stays open on same generation), an
    ///   active minigame with paid entry fees is NOT cancelled and NOT refunded.
    /// - When live recovers within grace, the same observation continues.
    /// - When sustained offline closes the gate, the minigame cancels with full
    ///   QC refund while an open monthly giveaway is NOT cancelled and keeps its
    ///   registered tickets intact.
    #[tokio::test]
    async fn offline_grace_keeps_minigame_and_sustained_offline_refunds_keeping_giveaway() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(dir.path()).await;
        let now = suit_core::now_millis();

        // Seed a follower with 500 QC and 3 permanent Tickets.
        let mut conn = db.acquire().await.unwrap();
        let viewer_id = suit_economy::upsert_viewer(
            &mut conn,
            &suit_economy::ViewerInput {
                twitch_user_id: "77701",
                login: "piloto_grace",
                display_name: "PilotoGrace",
                is_follower: Some(true),
            },
            now,
        )
        .await
        .unwrap();
        suit_economy::credit_qc(
            &mut conn,
            viewer_id,
            500,
            suit_economy::Op {
                event_id: "seed:qc:77701",
                actor: "streamer",
                source: suit_economy::ADMIN_ADJUSTMENT,
                reason: Some("seed grace test"),
                at: now,
            },
        )
        .await
        .unwrap();
        suit_economy::credit_tickets(
            &mut conn,
            viewer_id,
            3,
            suit_economy::Op {
                event_id: "seed:tickets:77701",
                actor: "streamer",
                source: suit_economy::ADMIN_ADJUSTMENT,
                reason: Some("seed grace test"),
                at: now,
            },
        )
        .await
        .unwrap();

        // Open a monthly (non-public) giveaway and register 1 Ticket.
        let g = suit_giveaway::store::open(
            &mut conn,
            &suit_giveaway::store::NewGiveaway {
                name: "Sorteo Mensual Grace".into(),
                is_public: false,
                prize_label: "Nave RSI".into(),
                closes_at: now + 3_600_000,
            },
            "streamer",
            now,
        )
        .await
        .unwrap();
        let reg =
            suit_giveaway::store::register(&mut conn, viewer_id, Some(1), "giveaway:grace:1", now)
                .await
                .unwrap();
        assert!(matches!(
            reg,
            suit_giveaway::store::Register::Entered { added: 1, total: 1 }
        ));
        assert_eq!(
            suit_economy::balances(&mut conn, viewer_id)
                .await
                .unwrap()
                .tickets,
            2
        );
        drop(conn);

        // Open LiveGate via LiveSink (generation 1) and open Minería Loca (100 QC fee).
        let gate = Arc::new(suit_commands::LiveGate::new());
        let sink = LiveSink {
            gate: gate.clone(),
            epoch: Arc::new(std::sync::Mutex::new(0)),
            telemetry: Arc::new(std::sync::Mutex::new(WatcherTelemetry::default())),
            mine: 0,
        };
        sink.publish(&live_at(now));
        let gen_before = gate.current().generation().expect("gate open");

        let mining = crate::mining::MiningHost::default();
        let opened = mining
            .open(
                &db,
                &|| gate.current(),
                suit_games::mining::Config {
                    entry_fee_qc: 100,
                    prize: suit_games::mining::Reward {
                        kind: suit_games::RewardKind::Qc,
                        amount: 500,
                    },
                    consolation: suit_games::mining::Reward {
                        kind: suit_games::RewardKind::Qc,
                        amount: 0,
                    },
                    penalty_qc: 0,
                    lobby_seconds: 120,
                    round_seconds: 30,
                },
            )
            .await
            .unwrap();
        assert_eq!(opened.phase, suit_games::mining::Phase::Lobby);

        {
            let mut conn = db.acquire().await.unwrap();
            let obs = gate.current().quiz_observation().expect("live observation");
            let join_at = suit_core::now_millis().max(now + 1);
            let joined =
                suit_games::mining::join(&mut conn, viewer_id, "PilotoGrace", obs, join_at)
                    .await
                    .unwrap();
            assert_eq!(joined, suit_games::mining::Join::Joined);
            assert_eq!(
                suit_economy::balances(&mut conn, viewer_id)
                    .await
                    .unwrap()
                    .qc,
                400
            );
        }

        // Transient offline during grace: Worker holds StreamState::Live open (no Offline
        // published, same generation). Stepping the minigame must NOT cancel or refund.
        let stepped_grace = mining
            .step(&db, &|| gate.current())
            .await
            .unwrap()
            .expect("mining active");
        assert_eq!(stepped_grace.phase, suit_games::mining::Phase::Lobby);
        assert_eq!(gate.current().generation(), Some(gen_before));
        {
            let mut conn = db.acquire().await.unwrap();
            assert_eq!(
                suit_economy::balances(&mut conn, viewer_id)
                    .await
                    .unwrap()
                    .qc,
                400
            );
        }

        // Sustained offline after grace expires: Worker publishes StreamState::Offline ->
        // gate closes -> minigame cancels with full QC refund, while monthly giveaway stays Open.
        sink.publish(&StreamState::Offline);
        assert!(!gate.current().is_open());
        let cancelled = mining
            .step(&db, &|| gate.current())
            .await
            .unwrap()
            .expect("mining cancelled view");
        assert_eq!(cancelled.phase, suit_games::mining::Phase::Cancelled);

        let mut conn = db.acquire().await.unwrap();
        let bal = suit_economy::balances(&mut conn, viewer_id).await.unwrap();
        assert_eq!(bal.qc, 500, "sustained offline refunds minigame entry fee");
        assert_eq!(bal.tickets, 2, "monthly giveaway ticket stays committed");
        let gv = suit_giveaway::store::view(&mut conn)
            .await
            .unwrap()
            .expect("monthly giveaway still exists");
        assert_eq!(gv.id, g.id);
        assert_eq!(gv.state, suit_giveaway::store::State::Open);
    }
}
