//! Twitch backend for SUIT. Keep these capabilities inside the Rust process.
#![forbid(unsafe_code)]

pub mod auth;
pub mod eventsub;
pub mod helix;
pub mod irc;

mod membership;
pub use membership::{Tier, User};

#[cfg(test)]
mod fixtures;
