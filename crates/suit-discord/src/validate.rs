//! Strict validation, masking, and error redaction for Discord webhook URLs.
//!
//! Security invariant (ADR-0023 / SQP-060):
//! - Only official HTTPS Discord hosts are accepted (`discord.com`,
//!   `ptb.discord.com`, `canary.discord.com`, `discordapp.com`).
//! - Only `/api/webhooks/<numeric-id>/<token>` paths with no userinfo,
//!   explicit port, query string, or fragment are accepted.
//! - The secret token never leaves this module unmasked in logs, errors,
//!   or IPC responses.

use std::fmt;
use zeroize::Zeroizing;

use crate::DiscordError;

const ALLOWED_HOSTS: [&str; 4] = [
    "discord.com",
    "ptb.discord.com",
    "canary.discord.com",
    "discordapp.com",
];

const MASK_SUFFIX: &str = "••••••••";

/// A validated Discord webhook URL whose secret token is zeroized on drop
/// and never printed by `Debug`.
#[derive(Clone)]
pub struct ValidatedWebhook {
    host: String,
    webhook_id: String,
    token: Zeroizing<String>,
    url: Zeroizing<String>,
}

impl ValidatedWebhook {
    /// Parses and strictly validates a Discord webhook URL.
    pub fn parse(raw: &str) -> Result<Self, DiscordError> {
        let trimmed = raw.trim();
        if trimmed.is_empty()
            || trimmed.len() > 256
            || trimmed.bytes().any(|b| b.is_ascii_control() || b == b' ')
        {
            return Err(DiscordError::InvalidWebhook);
        }
        let rest = trimmed
            .strip_prefix("https://")
            .ok_or(DiscordError::InvalidWebhook)?;
        if rest.contains(['?', '#', '@', '\\']) {
            return Err(DiscordError::InvalidWebhook);
        }
        let (host_raw, path) = rest.split_once('/').ok_or(DiscordError::InvalidWebhook)?;
        if host_raw.is_empty() || host_raw.contains(':') {
            return Err(DiscordError::InvalidWebhook);
        }
        let host = host_raw.to_ascii_lowercase();
        if !ALLOWED_HOSTS.contains(&host.as_str()) {
            return Err(DiscordError::InvalidWebhook);
        }

        let mut segments = path.split('/');
        let api = segments.next().ok_or(DiscordError::InvalidWebhook)?;
        let webhooks = segments.next().ok_or(DiscordError::InvalidWebhook)?;
        let webhook_id = segments.next().ok_or(DiscordError::InvalidWebhook)?;
        let token = segments.next().ok_or(DiscordError::InvalidWebhook)?;
        if segments.next().is_some() || api != "api" || webhooks != "webhooks" {
            return Err(DiscordError::InvalidWebhook);
        }

        if !(15..=22).contains(&webhook_id.len()) || !webhook_id.bytes().all(|b| b.is_ascii_digit())
        {
            return Err(DiscordError::InvalidWebhook);
        }
        if !(20..=120).contains(&token.len())
            || !token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return Err(DiscordError::InvalidWebhook);
        }

        let canonical = format!("https://{host}/api/webhooks/{webhook_id}/{token}");
        Ok(Self {
            host,
            webhook_id: webhook_id.to_owned(),
            token: Zeroizing::new(token.to_owned()),
            url: Zeroizing::new(canonical),
        })
    }

    /// Masked representation safe for UI display and logs.
    pub fn masked(&self) -> String {
        format!(
            "https://{}/api/webhooks/{}/{MASK_SUFFIX}",
            self.host, self.webhook_id
        )
    }

    /// Raw URL for internal HTTPS delivery and OS vault storage only.
    pub(crate) fn as_secret_url(&self) -> &str {
        &self.url
    }

    /// Secret token segment for redaction guards only.
    pub(crate) fn as_secret_token(&self) -> &str {
        &self.token
    }
}

impl fmt::Debug for ValidatedWebhook {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ValidatedWebhook")
            .field("masked", &self.masked())
            .finish()
    }
}

/// Masks any Discord webhook URL; unrecognized input is fully redacted.
pub fn mask_webhook_url(raw: &str) -> String {
    match ValidatedWebhook::parse(raw) {
        Ok(parsed) => parsed.masked(),
        Err(_) => MASK_SUFFIX.to_owned(),
    }
}

/// Strips any known webhook URL or token (and any `/api/webhooks/...` token
/// tail) from an error string before it can reach logs or IPC.
pub fn redact_error(message: &str, webhook: Option<&ValidatedWebhook>) -> String {
    let mut out = message.to_owned();
    if let Some(w) = webhook {
        out = out.replace(w.as_secret_url(), &w.masked());
        out = out.replace(w.as_secret_token(), MASK_SUFFIX);
    }
    redact_webhook_paths(&out)
}

fn redact_webhook_paths(input: &str) -> String {
    let marker = "/api/webhooks/";
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find(marker) {
        let after_marker = idx + marker.len();
        out.push_str(&rest[..after_marker]);
        let tail = &rest[after_marker..];
        if let Some(slash) = tail.find('/') {
            let id_part = &tail[..slash];
            let token_tail = &tail[slash + 1..];
            let token_len = token_tail
                .bytes()
                .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
                .count();
            if !id_part.is_empty() && token_len > 0 {
                out.push_str(id_part);
                out.push('/');
                out.push_str(MASK_SUFFIX);
                rest = &token_tail[token_len..];
                continue;
            }
        }
        rest = tail;
    }
    out.push_str(rest);
    out
}
