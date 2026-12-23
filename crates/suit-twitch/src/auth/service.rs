use super::{Activation, Error, Identity, Poll, Role, Session};
use std::time::Duration;
use suit_core::{DataEnvironment, ErrorCode, Result};
use tokio::sync::{mpsc, oneshot};
use zeroize::Zeroizing;

/// Backend only. Keep the token for a single request and never log its contents.
pub struct SecretToken {
    value: Zeroizing<String>,
    role: Role,
    identity: Identity,
}

impl SecretToken {
    pub fn bearer(&self) -> &str {
        &self.value
    }

    pub fn identity(&self) -> &Identity {
        &self.identity
    }
}

pub trait TokenSource: Send + Sync {
    fn bot_token(&self) -> impl Future<Output = Result<SecretToken>> + Send;
    fn broadcaster_token(&self) -> impl Future<Output = Result<SecretToken>> + Send;
    /// Report a 401 with the exact credential used for the failed request.
    fn invalidate(&self, rejected: SecretToken) -> impl Future<Output = Result<()>> + Send;
}

impl From<Error> for suit_core::Error {
    fn from(error: Error) -> Self {
        use ErrorCode::*;
        let (code, reason, message) = match error {
            Error::InvalidConfiguration => (
                InvalidArgument,
                "INVALID_CONFIGURATION",
                "Check the Twitch client and account names",
            ),
            Error::Network => (Internal, "NETWORK", "Twitch is temporarily unavailable"),
            Error::InvalidResponse => (Internal, "INVALID_RESPONSE", "Invalid Twitch response"),
            Error::Denied => (
                InvalidStateTransition,
                "DENIED",
                "Twitch authorization denied",
            ),
            Error::Unauthorized => (
                InvalidStateTransition,
                "UNAUTHORIZED",
                "Reconnect the Twitch account",
            ),
            Error::Expired => (
                InvalidStateTransition,
                "EXPIRED",
                "The activation code expired",
            ),
            Error::Busy => (Conflict, "BUSY", "Account already connected or pairing"),
            Error::Disconnected => (
                InvalidStateTransition,
                "DISCONNECTED",
                "Account disconnected",
            ),
            Error::Storage => (Internal, "STORAGE", "Credential storage unavailable"),
            Error::RevokeFailed => (
                Internal,
                "REVOKE_FAILED",
                "Disconnected locally but Twitch revocation is unconfirmed",
            ),
        };
        Self::new(code, message).with_details(serde_json::json!({"twitchAuth": reason}))
    }
}

type Reply<T> = oneshot::Sender<super::Result<T>>;

enum Request {
    Begin(Role, Reply<Activation>),
    BeginBotSwitch(String, Reply<Activation>),
    Poll(Role, Reply<Poll>),
    Cancel(Role, Reply<()>),
    Disconnect(Role, Reply<()>),
    Token(Role, Reply<SecretToken>),
    Invalidate(SecretToken, Reply<()>),
    Shutdown(Reply<()>),
}

/// A single task serializes rotations and writes, even if a caller drops its
/// response future. Open once per profile and await shutdown before switching.
#[derive(Clone)]
pub struct TwitchAuth(mpsc::Sender<Request>, DataEnvironment);

impl TwitchAuth {
    pub async fn open(
        client_id: &str,
        environment: DataEnvironment,
        broadcaster: &str,
        bot: &str,
    ) -> Result<Self> {
        Self::open_profile(client_id, environment, broadcaster, bot, None).await
    }

    /// A newly installed database must never inherit earlier OAuth pins or tokens.
    pub async fn open_profile(
        client_id: &str,
        environment: DataEnvironment,
        broadcaster: &str,
        bot: &str,
        generation: Option<uuid::Uuid>,
    ) -> Result<Self> {
        let session = Session::open(client_id, environment, broadcaster, bot, generation).await?;
        Ok(Self::start_in(session, environment))
    }

    /// The vault profile is immutable for the lifetime of this service.
    pub(crate) fn environment(&self) -> DataEnvironment {
        self.1
    }

    #[cfg(test)]
    pub(super) fn start(session: Session) -> Self {
        Self::start_in(session, DataEnvironment::Production)
    }

    pub(super) fn start_in(mut session: Session, environment: DataEnvironment) -> Self {
        let (tx, mut rx) = mpsc::channel(32);
        tokio::spawn(async move {
            // The first tick is immediate. access() checks the TTL and 55-minute
            // validation deadline before handing out any credentials.
            let mut tick = tokio::time::interval(Duration::from_secs(60));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let shutdown = loop {
                let request = tokio::select! {
                    _ = tick.tick() => {
                        for role in [Role::Bot, Role::Broadcaster] {
                            session.expire(role).await;
                            if session.accounts[role.index()].tokens.is_some() {
                                // A failed check leaves no verified token. The next
                                // consumer must pass validation or receive an error.
                                let _ = session.access(role).await;
                            }
                        }
                        continue;
                    }
                    incoming = rx.recv() => match incoming {
                        Some(request) => request,
                        None => break None,
                    }
                };
                match request {
                    Request::Begin(role, reply) => {
                        if reply
                            .send(session.begin(role).await)
                            .is_err_and(|r| r.is_ok())
                        {
                            session.cancel(role).await;
                        }
                    }
                    Request::BeginBotSwitch(login, reply) => {
                        if reply
                            .send(session.begin_bot_switch(&login).await)
                            .is_err_and(|r| r.is_ok())
                        {
                            session.cancel(Role::Bot).await;
                        }
                    }
                    Request::Poll(role, reply) => {
                        let _ = reply.send(session.poll(role).await);
                    }
                    Request::Cancel(role, reply) => {
                        session.cancel(role).await;
                        let _ = reply.send(Ok(()));
                    }
                    Request::Disconnect(role, reply) => {
                        let _ = reply.send(session.disconnect(role).await);
                    }
                    Request::Token(role, reply) => {
                        let _ = reply.send(session.access(role).await.map(|access| SecretToken {
                            value: Zeroizing::new(access.bearer().to_owned()),
                            role,
                            identity: access.identity.clone(),
                        }));
                    }
                    Request::Invalidate(rejected, reply) => {
                        // An old response can arrive after another caller rotated.
                        if session.accounts[rejected.role.index()]
                            .tokens
                            .as_ref()
                            .is_some_and(|t| t.access_token == rejected.bearer())
                        {
                            session.invalidate(rejected.role);
                        }
                        let _ = reply.send(Ok(()));
                    }
                    Request::Shutdown(reply) => break Some(reply),
                }
            };
            rx.close();
            for role in [Role::Bot, Role::Broadcaster] {
                session.cancel(role).await;
            }
            if let Some(reply) = shutdown {
                let _ = reply.send(Ok(()));
            }
        });
        Self(tx, environment)
    }

    async fn call<T>(&self, request: impl FnOnce(Reply<T>) -> Request) -> Result<T> {
        let (tx, rx) = oneshot::channel();
        let closed = || suit_core::Error::internal("Twitch authorization service closed");
        self.0.send(request(tx)).await.map_err(|_| closed())?;
        rx.await.map_err(|_| closed())?.map_err(Into::into)
    }

    pub async fn begin(&self, role: Role) -> Result<Activation> {
        self.call(|reply| Request::Begin(role, reply)).await
    }

    /// After explicit user confirmation, stop IRC, disconnect the bot and
    /// reopen with the new configured login. Poll or cancel as Role::Bot.
    /// Only a new, verified identity matching that login can replace the pin.
    pub async fn begin_bot_switch(&self, expected_login: &str) -> Result<Activation> {
        self.call(|reply| Request::BeginBotSwitch(expected_login.to_owned(), reply))
            .await
    }

    pub async fn poll(&self, role: Role) -> Result<Poll> {
        self.call(|reply| Request::Poll(role, reply)).await
    }

    pub async fn cancel(&self, role: Role) -> Result<()> {
        self.call(|reply| Request::Cancel(role, reply)).await
    }

    pub async fn disconnect(&self, role: Role) -> Result<()> {
        self.call(|reply| Request::Disconnect(role, reply)).await
    }

    /// Stop all clones once previously queued work has finished.
    pub async fn shutdown(&self) -> Result<()> {
        self.call(Request::Shutdown).await
    }
}

impl TokenSource for TwitchAuth {
    async fn bot_token(&self) -> Result<SecretToken> {
        self.call(|reply| Request::Token(Role::Bot, reply)).await
    }

    async fn broadcaster_token(&self) -> Result<SecretToken> {
        self.call(|reply| Request::Token(Role::Broadcaster, reply))
            .await
    }

    async fn invalidate(&self, rejected: SecretToken) -> Result<()> {
        self.call(|reply| Request::Invalidate(rejected, reply))
            .await
    }
}
