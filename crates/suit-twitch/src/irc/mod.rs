//! Twitch chat (IRC) for the bot account (ADR-0023 §6, SQP-004b). Owned by
//! Claude. A small client over TLS instead of the `twitch-irc` crate, so the
//! bot token stays zeroized, a refused login reports the exact token to
//! [`TokenSource::invalidate`](crate::auth::TokenSource::invalidate), and the
//! whole connection can be tested against a local server.

mod client;
mod message;
#[cfg(test)]
mod tests;

pub use client::{DisconnectReason, IrcClient, IrcEvent};
pub use message::{ChatLine, MAX_CHAT_CHARS, valid_login};
