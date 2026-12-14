//! Desktop Twitch wiring (SQP-004c): the per-profile config, the account
//! pairing flow and the live chat service.
//!
//! Credentials stay inside `suit_twitch::auth::TwitchAuth` (OS credential
//! store). Nothing here serializes a token or a device code: the UI only gets
//! the short user code, the fixed activation URL, logins and states.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use suit_commands::{ChatService, ChatStatus, HelixWhisperer, Router};
use suit_core::{DataEnvironment, Error, ErrorCode, Result};
use suit_twitch::auth::{Poll, Role, TokenSource, TwitchAuth};
use suit_twitch::helix::Helix;
use suit_twitch::irc::{DisconnectReason, IrcClient};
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
    Pending,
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
            RoleState::Pending => ("pending", None, None),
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

#[derive(Default)]
struct Inner {
    config: Option<TwitchConfig>,
    config_error: Option<Error>,
    auth: Option<TwitchAuth>,
    /// Bumped whenever `auth` is replaced, so late answers from an old
    /// service never overwrite the state of a new one.
    generation: u64,
    roles: [Option<RoleState>; 2],
    chat: Option<ChatRuntime>,
    /// The last status of a chat that has stopped.
    last_chat: ChatStatus,
}

impl Inner {
    fn role(&self, role: RoleName) -> RoleState {
        self.roles[role.index()]
            .clone()
            .unwrap_or(RoleState::Disconnected(None))
    }
}

/// Owns the Twitch side of one profile. All methods are safe to call
/// concurrently; network calls run without holding the lock.
pub struct TwitchHub {
    dir: PathBuf,
    environment: DataEnvironment,
    inner: Arc<Mutex<Inner>>,
}

/// Checks the stored credentials of both roles once after the auth service
/// opens. Only a role still in `Checking` is updated: a pairing the streamer
/// started meanwhile keeps its own state.
async fn probe(auth: TwitchAuth, generation: u64, inner: Arc<Mutex<Inner>>) {
    for role in [RoleName::Bot, RoleName::Broadcaster] {
        let token = match role {
            RoleName::Bot => auth.bot_token().await,
            RoleName::Broadcaster => auth.broadcaster_token().await,
        };
        // Keep only the login; the token is dropped (and zeroized) here.
        let state = match token {
            Ok(token) => RoleState::Connected(token.identity().login.clone()),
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

fn auth_unavailable(state: &RoleState) -> Error {
    match state {
        RoleState::Unavailable(e) => e.clone(),
        _ => not_configured(),
    }
}

impl TwitchHub {
    pub fn new(dir: PathBuf, environment: DataEnvironment) -> Self {
        Self {
            dir,
            environment,
            inner: Arc::new(Mutex::new(Inner::default())),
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

    /// Replaces the config: stops the chat, closes the old auth service,
    /// saves the new values and reopens.
    pub async fn configure(&self, client_id: &str, bot_login: &str) -> Result<TwitchStatus> {
        let config = TwitchConfig::new(client_id, bot_login)?;
        let mut inner = self.inner.lock().await;
        if inner.config.as_ref() != Some(&config) {
            Self::stop_all(&mut inner).await;
            save_config(&self.path(), &config)?;
            inner.config = Some(config);
            inner.config_error = None;
            self.start_auth(&mut inner).await;
        }
        Ok(self.snapshot(&inner))
    }

    async fn start_auth(&self, inner: &mut Inner) {
        inner.generation += 1;
        inner.auth = None;
        let Some(config) = inner.config.clone() else {
            inner.roles = [None, None];
            return;
        };
        match TwitchAuth::open(
            &config.client_id,
            self.environment,
            CHANNEL,
            &config.bot_login,
        )
        .await
        {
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

    async fn stop_all(inner: &mut Inner) {
        if let Some(chat) = inner.chat.take() {
            inner.last_chat = chat.status.borrow().clone();
            chat.stop().await;
        }
        if let Some(auth) = inner.auth.take() {
            let _ = auth.shutdown().await;
        }
    }

    fn snapshot(&self, inner: &Inner) -> TwitchStatus {
        let chat = match &inner.chat {
            Some(c) => chat_state(c.running(), &c.status.borrow()),
            None => chat_state(false, &inner.last_chat),
        };
        TwitchStatus {
            channel: CHANNEL,
            client_id: inner.config.as_ref().map(|c| c.client_id.clone()),
            bot_login: inner.config.as_ref().map(|c| c.bot_login.clone()),
            config_error: inner.config_error.clone(),
            broadcaster: (&inner.role(RoleName::Broadcaster)).into(),
            bot: (&inner.role(RoleName::Bot)).into(),
            chat,
        }
    }

    pub async fn status(&self) -> TwitchStatus {
        let inner = self.inner.lock().await;
        self.snapshot(&inner)
    }

    /// The auth handle and its generation, or why there is none.
    async fn auth(&self, role: RoleName) -> Result<(TwitchAuth, u64)> {
        let inner = self.inner.lock().await;
        match &inner.auth {
            Some(auth) => Ok((auth.clone(), inner.generation)),
            None => Err(auth_unavailable(&inner.role(role))),
        }
    }

    /// Updates a role unless the auth service was replaced meanwhile.
    async fn set_role(&self, generation: u64, role: RoleName, state: RoleState) {
        let mut inner = self.inner.lock().await;
        if inner.generation == generation {
            inner.roles[role.index()] = Some(state);
        }
    }

    pub async fn begin(&self, role: RoleName) -> Result<ActivationDto> {
        let (auth, generation) = self.auth(role).await?;
        let activation = auth.begin(role.role()).await?;
        self.set_role(generation, role, RoleState::Pending).await;
        Ok(ActivationDto {
            user_code: activation.user_code,
            url: activation.url,
            expires_in_ms: millis(activation.expires_in),
            poll_after_ms: millis(activation.poll_after),
        })
    }

    pub async fn poll(&self, role: RoleName) -> Result<PollDto> {
        let (auth, generation) = self.auth(role).await?;
        match auth.poll(role.role()).await {
            Ok(Poll::Wait(wait)) => Ok(PollDto::Pending {
                retry_in_ms: millis(wait),
            }),
            Ok(Poll::Connected(identity)) => {
                let login = identity.login;
                self.set_role(generation, role, RoleState::Connected(login.clone()))
                    .await;
                Ok(PollDto::Connected { login })
            }
            Err(e) => {
                self.set_role(generation, role, state_after_error(e.clone()))
                    .await;
                Err(e)
            }
        }
    }

    pub async fn cancel(&self, role: RoleName) -> Result<TwitchStatus> {
        let (auth, generation) = self.auth(role).await?;
        auth.cancel(role.role()).await?;
        {
            let mut inner = self.inner.lock().await;
            if inner.generation == generation && matches!(inner.role(role), RoleState::Pending) {
                inner.roles[role.index()] = Some(RoleState::Disconnected(None));
            }
        }
        Ok(self.status().await)
    }

    /// Revokes and forgets a role's tokens. Disconnecting the bot stops the chat.
    pub async fn disconnect(&self, role: RoleName) -> Result<TwitchStatus> {
        if role == RoleName::Bot {
            self.chat_stop().await;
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
        self.set_role(generation, role, state).await;
        result?;
        Ok(self.status().await)
    }

    /// Joins the owner's channel as the bot and starts answering commands.
    pub async fn chat_start(&self, pool: SqlitePool) -> Result<TwitchStatus> {
        let mut inner = self.inner.lock().await;
        if inner.chat.as_ref().is_some_and(ChatRuntime::running) {
            return Ok(self.snapshot(&inner));
        }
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
        let helix = Helix::new(&config.client_id, auth.clone())?;
        let (irc, events) = IrcClient::spawn(auth, CHANNEL)?;
        let service = ChatService::new(
            pool,
            Router::default(),
            irc.clone(),
            HelixWhisperer::new(helix),
        );
        let status = service.status();
        let (stop, stop_rx) = watch::channel(false);
        let task = tokio::spawn(service.run(events, stop_rx));
        inner.chat = Some(ChatRuntime {
            irc,
            stop,
            status,
            task,
        });
        tracing::info!("Twitch chat started");
        Ok(self.snapshot(&inner))
    }

    pub async fn chat_stop(&self) -> TwitchStatus {
        let mut inner = self.inner.lock().await;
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
        let mut inner = self.inner.lock().await;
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
