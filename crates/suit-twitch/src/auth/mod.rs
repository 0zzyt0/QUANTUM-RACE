//! Device authorization for a public client. Keep one owner per app/profile.
//! Clone the service handle for consumers. Its task owns both roles and the vault.
mod service;
pub use service::{SecretToken, TokenSource, TwitchAuth};
use suit_core::DataEnvironment;
mod http;
#[cfg(test)]
mod tests;
mod vault;

use http::{Exchange, OAuth};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio::time::Instant;
use vault::Vault;
use zeroize::{ZeroizeOnDrop, Zeroizing};

type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum Error {
    InvalidConfiguration,
    Network,
    InvalidResponse,
    Denied,
    Unauthorized,
    Expired,
    Busy,
    Disconnected,
    Storage,
    RevokeFailed,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Broadcaster,
    Bot,
}

impl Role {
    fn scopes(self) -> &'static [&'static str] {
        match self {
            Self::Broadcaster => &[
                "channel:read:subscriptions",
                "moderator:read:chatters",
                "moderator:read:followers",
                "bits:read",
                "channel:read:hype_train",
            ],
            Self::Bot => &["chat:read", "chat:edit", "user:manage:whispers"],
        }
    }
    fn index(self) -> usize {
        usize::from(self == Self::Bot)
    }
}

#[derive(Serialize, Deserialize, ZeroizeOnDrop)]
struct Tokens {
    access_token: String,
    refresh_token: String,
}

impl Tokens {
    fn valid(&self) -> bool {
        http::secret_valid(&self.access_token) && http::secret_valid(&self.refresh_token)
    }
}

#[derive(Serialize, Deserialize, Default)]
struct Account {
    pin: Option<String>,
    tokens: Option<Tokens>,
}

fn valid_id(id: &str) -> bool {
    (1..=32).contains(&id.len()) && !id.starts_with('0') && id.bytes().all(|c| c.is_ascii_digit())
}

fn valid_login(login: &str) -> bool {
    (1..=25).contains(&login.len())
        && login
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

/// Only the short-lived user code and fixed Twitch activation URL go to the UI.
pub struct Activation {
    pub user_code: String,
    pub url: String,
    pub expires_in: Duration,
    pub poll_after: Duration,
}

enum Pairing {
    Device(Zeroizing<String>),
    Verifying(Tokens),
    Expired,
}

#[derive(Clone, Copy)]
enum Binding {
    Preserve,
    ReplaceBot,
}

struct Pending {
    binding: Binding,
    phase: Pairing,
    deadline: Instant,
    next: Instant,
    interval: Duration,
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct Identity {
    pub user_id: String,
    pub login: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Poll {
    Wait(Duration),
    Connected(Identity),
}

struct Verified {
    identity: Identity,
    check_at: Instant,
}

/// A short-lived backend borrow. No Debug, Clone or Serialize implementation.
struct Access<'a> {
    pub identity: &'a Identity,
    token: &'a str,
}

impl Access<'_> {
    fn bearer(&self) -> &str {
        self.token
    }
}

struct Session {
    oauth: OAuth,
    vault: Vault,
    expected: [String; 2],
    accounts: [Account; 2],
    pending: [Option<Pending>; 2],
    verified: [Option<Verified>; 2],
    storage_failed: bool,
}

impl Session {
    /// Load pins and untrusted credentials. Call access on startup and at least
    /// every 55 minutes while connected. The first call always validates online.
    async fn open(
        client_id: &str,
        environment: DataEnvironment,
        broadcaster: &str,
        bot: &str,
        generation: Option<uuid::Uuid>,
    ) -> Result<Self> {
        let profile = match environment {
            DataEnvironment::Demo => "demo",
            DataEnvironment::Production => "production",
        };
        let suffix = generation.map(|id| format!(".{id}")).unwrap_or_default();
        Self::load(
            client_id,
            broadcaster,
            bot,
            Vault::platform(format!("suit.twitch.v1.{profile}.{client_id}{suffix}")),
        )
        .await
    }

    async fn load(client_id: &str, broadcaster: &str, bot: &str, vault: Vault) -> Result<Self> {
        if !(10..=100).contains(&client_id.len())
            || !client_id.bytes().all(|b| b.is_ascii_alphanumeric())
            || !valid_login(broadcaster)
            || !valid_login(bot)
            || broadcaster == bot
        {
            return Err(Error::InvalidConfiguration);
        }
        let accounts: [Account; 2] = match vault.load().await? {
            None => Default::default(),
            Some(data) => {
                serde_json::from_slice(&Zeroizing::new(data)).map_err(|_| Error::Storage)?
            }
        };
        if accounts.iter().any(|a| {
            a.pin.as_deref().is_some_and(|p| !valid_id(p))
                || a.tokens
                    .as_ref()
                    .is_some_and(|t| a.pin.is_none() || !t.valid())
        }) || (accounts[0].pin.is_some() && accounts[0].pin == accounts[1].pin)
        {
            return Err(Error::Storage);
        }
        Ok(Self {
            oauth: OAuth::new(client_id.to_owned())?,
            vault,
            accounts,
            expected: [broadcaster.to_owned(), bot.to_owned()],
            pending: [None, None],
            verified: [None, None],
            storage_failed: false,
        })
    }

    fn ready(&self) -> Result<()> {
        if self.storage_failed {
            Err(Error::Storage)
        } else {
            Ok(())
        }
    }

    async fn persist(&mut self) -> Result<()> {
        // On any ambiguous write, require a fresh read before using either role.
        self.storage_failed = true;
        let bytes = Zeroizing::new(serde_json::to_vec(&self.accounts).map_err(|_| Error::Storage)?);
        self.vault.save(bytes).await?;
        self.storage_failed = false;
        Ok(())
    }

    async fn begin(&mut self, role: Role) -> Result<Activation> {
        self.start_pairing(role, Binding::Preserve).await
    }

    async fn begin_bot_switch(&mut self, expected_login: &str) -> Result<Activation> {
        self.ready()?;
        let i = Role::Bot.index();
        if self.expected[i] != expected_login || self.accounts[i].pin.is_none() {
            return Err(Error::InvalidConfiguration);
        }
        self.start_pairing(Role::Bot, Binding::ReplaceBot).await
    }

    async fn start_pairing(&mut self, role: Role, binding: Binding) -> Result<Activation> {
        self.ready()?;
        let i = role.index();
        let now = Instant::now();
        if self.accounts[i].tokens.is_some()
            || self.pending[i].as_ref().is_some_and(|p| p.deadline > now)
        {
            return Err(Error::Busy);
        }
        self.cancel(role).await;
        let now = Instant::now();
        let grant = self.oauth.start(role).await?;
        let interval = Duration::from_secs(grant.interval.max(5));
        let deadline = now + Duration::from_secs(grant.expires_in);
        if deadline <= Instant::now() {
            return Err(Error::Expired);
        }
        self.pending[i] = Some(Pending {
            binding,
            phase: Pairing::Device(grant.device_code),
            deadline,
            next: Instant::now() + interval,
            interval,
        });
        Ok(Activation {
            url: format!(
                "https://www.twitch.tv/activate?public=true&device-code={}",
                grant.user_code
            ),
            user_code: grant.user_code,
            expires_in: deadline.saturating_duration_since(Instant::now()),
            poll_after: interval,
        })
    }

    // A best-effort revoke must never hide the original pairing error.
    async fn discard(&self, phase: Pairing) {
        if let Pairing::Verifying(tokens) = phase {
            let _ = self.oauth.revoke(&tokens.access_token).await;
        }
    }

    async fn cancel(&mut self, role: Role) {
        if let Some(p) = self.pending[role.index()].take() {
            self.discard(p.phase).await;
        }
    }

    // Clear abandoned grants even when the UI never polls again. Keep the
    // expired state so a late poll still gets EXPIRED instead of DISCONNECTED.
    async fn expire(&mut self, role: Role) {
        if let Some(p) = &mut self.pending[role.index()]
            && Instant::now() >= p.deadline
        {
            let phase = std::mem::replace(&mut p.phase, Pairing::Expired);
            self.discard(phase).await;
        }
    }

    async fn poll(&mut self, role: Role) -> Result<Poll> {
        self.ready()?;
        let i = role.index();
        let mut p = self.pending[i].take().ok_or(Error::Disconnected)?;
        let now = Instant::now();
        if now >= p.deadline {
            self.discard(p.phase).await;
            return Err(Error::Expired);
        }
        if now < p.next {
            let wait = p.next.min(p.deadline) - now;
            self.pending[i] = Some(p);
            return Ok(Poll::Wait(wait));
        }
        // A successful exchange consumes the device code. Only retry
        // validation from then on, without granting access or persisting yet.
        if let Pairing::Device(code) = &p.phase {
            match self.oauth.exchange(role, code).await {
                Ok(Exchange::Authorized(tokens)) => p.phase = Pairing::Verifying(tokens),
                Ok(Exchange::Pending) => (),
                Ok(Exchange::SlowDown) | Err(Error::Network) => {
                    p.interval += Duration::from_secs(5)
                }
                Err(e) => return Err(e),
            }
        }
        if Instant::now() >= p.deadline {
            self.discard(p.phase).await;
            return Err(Error::Expired);
        }
        if let Pairing::Verifying(tokens) = p.phase {
            let result = self.verify(role, &tokens, p.binding).await;
            if Instant::now() >= p.deadline {
                self.discard(Pairing::Verifying(tokens)).await;
                return Err(Error::Expired);
            }
            match result {
                Ok(verified) => {
                    // Commit the verified identity and credentials together. There
                    // is never a persisted state with the old pin removed first.
                    let previous = std::mem::replace(
                        &mut self.accounts[i],
                        Account {
                            pin: Some(verified.identity.user_id.clone()),
                            tokens: Some(tokens),
                        },
                    );
                    if let Err(e) = self.persist().await {
                        let rejected = std::mem::replace(&mut self.accounts[i], previous);
                        if let Some(tokens) = rejected.tokens {
                            self.discard(Pairing::Verifying(tokens)).await;
                        }
                        return Err(e);
                    }
                    let identity = verified.identity.clone();
                    self.verified[i] = Some(verified);
                    return Ok(Poll::Connected(identity));
                }
                Err(Error::Network) => {
                    p.phase = Pairing::Verifying(tokens);
                    p.interval += Duration::from_secs(5);
                }
                Err(e) => {
                    self.discard(Pairing::Verifying(tokens)).await;
                    return Err(e);
                }
            }
        }
        p.next = (Instant::now() + p.interval).min(p.deadline);
        let wait = p.next.saturating_duration_since(Instant::now());
        self.pending[i] = Some(p);
        Ok(Poll::Wait(wait))
    }

    async fn verify(&self, role: Role, tokens: &Tokens, binding: Binding) -> Result<Verified> {
        let i = role.index();
        let now = Instant::now();
        let (identity, ttl) = self.oauth.validate(role, &tokens.access_token).await?;
        let matches = match (binding, &self.accounts[i].pin) {
            (Binding::Preserve, Some(pin)) => pin == &identity.user_id,
            (Binding::Preserve, None) => identity.login == self.expected[i],
            (Binding::ReplaceBot, Some(pin)) => {
                role == Role::Bot && pin != &identity.user_id && identity.login == self.expected[i]
            }
            (Binding::ReplaceBot, None) => false,
        };
        if !matches || self.accounts[1 - i].pin.as_ref() == Some(&identity.user_id) {
            return Err(Error::Denied);
        }
        let check_at = now + ttl.min(Duration::from_secs(55 * 60));
        if check_at <= Instant::now() {
            return Err(Error::Unauthorized);
        }
        Ok(Verified { identity, check_at })
    }

    /// Invalidate cached verification immediately after a backend API returns 401.
    fn invalidate(&mut self, role: Role) {
        self.verified[role.index()] = None;
    }

    async fn revalidate(&mut self, role: Role) -> Result<Verified> {
        let i = role.index();
        let tokens = self.accounts[i]
            .tokens
            .as_ref()
            .ok_or(Error::Disconnected)?;
        match self.verify(role, tokens, Binding::Preserve).await {
            Err(Error::Unauthorized) => {
                let rotated = self.oauth.refresh(&tokens.refresh_token).await?;
                // Persist the replacement before a network interruption can lose
                // the one-use refresh token. The pin remains unchanged.
                self.accounts[i].tokens = Some(rotated);
                self.persist().await?;
                self.verify(
                    role,
                    self.accounts[i]
                        .tokens
                        .as_ref()
                        .ok_or(Error::Disconnected)?,
                    Binding::Preserve,
                )
                .await
            }
            result => result,
        }
    }

    async fn access(&mut self, role: Role) -> Result<Access<'_>> {
        self.ready()?;
        let i = role.index();
        if self.verified[i]
            .as_ref()
            .is_none_or(|v| Instant::now() >= v.check_at)
        {
            self.verified[i] = None;
            match self.revalidate(role).await {
                Ok(verified) => self.verified[i] = Some(verified),
                Err(e @ (Error::Unauthorized | Error::Denied)) => {
                    self.accounts[i].tokens = None;
                    self.persist().await?;
                    return Err(e);
                }
                Err(e) => return Err(e),
            }
        }
        Ok(Access {
            identity: &self.verified[i]
                .as_ref()
                .ok_or(Error::Disconnected)?
                .identity,
            token: &self.accounts[i]
                .tokens
                .as_ref()
                .ok_or(Error::Disconnected)?
                .access_token,
        })
    }

    /// Preserve identity pins, remove credentials locally before remote revocation.
    async fn disconnect(&mut self, role: Role) -> Result<()> {
        self.ready()?;
        self.cancel(role).await;
        self.invalidate(role);
        if let Some(tokens) = self.accounts[role.index()].tokens.take() {
            self.persist().await?;
            self.oauth
                .revoke(&tokens.access_token)
                .await
                .map_err(|_| Error::RevokeFailed)?;
        }
        Ok(())
    }
}
