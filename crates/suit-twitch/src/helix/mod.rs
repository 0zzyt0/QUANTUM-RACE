//! Twitch Helix transport. Share one instance per signed-in bot across callers.
//! The router owns per-viewer cooldowns and any generic public fallback.
//! https://dev.twitch.tv/docs/api/reference/whispers#send-whisper

mod limits;
mod read;
pub use read::{Chatters, Stream, SyncSummary};
#[cfg(test)]
mod read_tests;

use crate::auth::TokenSource;
use limits::Limits;
use reqwest::{Client, StatusCode, header, redirect, retry};
use std::time::Duration;
use suit_core::{Error, ErrorCode, Result};
use tokio::{sync::Mutex, time::Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhisperOutcome {
    /// Twitch returned 204. Its moderation system may still drop the message.
    Accepted,
    /// HTTP 400, 403 or 404. Privacy settings and account restrictions can
    /// cause 403. Never echo the private body in chat.
    Rejected,
    /// HTTP 401 invalidates the cached verification. Twitch also returns
    /// 401 for a missing scope or an unverified sender phone, so pause
    /// whispers instead of retrying authentication in a loop.
    Unauthorized,
    RateLimited {
        retry_after: Duration,
    },
    /// A transport failure or unexpected status leaves delivery uncertain.
    /// Do not retry automatically.
    Unknown,
}

pub struct Helix<T> {
    tokens: T,
    client: Client,
    client_id: String,
    limits: Mutex<Limits>,
    broadcaster_backoff: Mutex<Option<Instant>>,
    #[cfg(test)]
    pub(crate) mock_url: String,
    #[cfg(test)]
    pub(crate) mock_base: String,
}

fn invalid_input() -> Error {
    Error::new(ErrorCode::InvalidArgument, "Invalid Twitch whisper input")
}

pub(crate) fn valid_id(id: &str) -> bool {
    (1..=32).contains(&id.len()) && !id.starts_with('0') && id.bytes().all(|b| b.is_ascii_digit())
}

impl<T: TokenSource> Helix<T> {
    pub fn new(client_id: &str, tokens: T) -> Result<Self> {
        if !(10..=100).contains(&client_id.len())
            || !client_id.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return Err(invalid_input());
        }
        let client = Client::builder()
            .redirect(redirect::Policy::none())
            .retry(retry::never())
            .timeout(Duration::from_secs(10))
            .https_only(!cfg!(test))
            .build()
            .map_err(|_| Error::internal("Cannot initialize Twitch Helix"))?;
        Ok(Self {
            tokens,
            client,
            client_id: client_id.to_owned(),
            limits: Mutex::new(Limits::default()),
            broadcaster_backoff: Mutex::new(None),
            #[cfg(test)]
            mock_url: String::new(),
            #[cfg(test)]
            mock_base: String::new(),
        })
    }

    /// Dispatch from a worker outside the IRC read loop. Sends are serialized
    /// through the HTTP response so that a 429 also delays queued requests.
    /// Each HTTP call has a ten-second timeout.
    ///
    /// One send attempt. Use the first-contact limit because the bot has no
    /// reliable record of prior inbound whispers. Never send text via the URL.
    pub async fn send_whisper(&self, to: &str, text: &str) -> Result<WhisperOutcome> {
        if !valid_id(to) || text.trim().is_empty() || text.chars().take(501).count() > 500 {
            return Err(invalid_input());
        }
        // Serialize dispatch so that a server backoff applies to queued sends.
        let mut limits = self.limits.lock().await;
        if let Some(retry_after) = limits.wait(to, Instant::now()) {
            return Ok(WhisperOutcome::RateLimited { retry_after });
        }
        let token = self.tokens.bot_token().await?;
        let from = &token.identity().user_id;
        if !valid_id(from) || from == to {
            return Err(invalid_input());
        }
        #[cfg(not(test))]
        let endpoint = "https://api.twitch.tv/helix/whispers";
        #[cfg(test)]
        let endpoint = &self.mock_url;

        let body = serde_json::to_vec(&serde_json::json!({"message": text}))
            .map_err(|_| invalid_input())?;
        let request = self
            .client
            .post(format!("{endpoint}?from_user_id={from}&to_user_id={to}"))
            .header("Client-Id", &self.client_id)
            .bearer_auth(token.bearer())
            .header(header::CONTENT_TYPE, "application/json")
            .body(body)
            .build()
            .map_err(|_| Error::internal("Cannot prepare Twitch whisper"))?;
        // Reserve before awaiting I/O. A cancelled send may have reached Twitch.
        limits.record(to, Instant::now());
        let Ok(response) = self.client.execute(request).await else {
            return Ok(WhisperOutcome::Unknown);
        };
        // Ignore the response body. It may contain private provider details.
        match response.status() {
            StatusCode::NO_CONTENT => Ok(WhisperOutcome::Accepted),
            StatusCode::BAD_REQUEST | StatusCode::FORBIDDEN | StatusCode::NOT_FOUND => {
                Ok(WhisperOutcome::Rejected)
            }
            StatusCode::UNAUTHORIZED => {
                self.tokens.invalidate(token).await?;
                Ok(WhisperOutcome::Unauthorized)
            }
            StatusCode::TOO_MANY_REQUESTS => {
                let retry_after = limits.backoff(response.headers(), Instant::now());
                Ok(WhisperOutcome::RateLimited { retry_after })
            }
            _ => Ok(WhisperOutcome::Unknown),
        }
    }
}
