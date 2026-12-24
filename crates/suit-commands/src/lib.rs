//! Chat commands of SUIT - QUANTUM PLAY! (ADR-0023 §6, SQP-004).
//!
//! The parser, limits and texts are pure. [`Router`] runs a command against
//! the economy inside one database transaction and returns what the bot should
//! send; the IRC and Helix clients only deliver it. [`ChatService`] connects
//! them to live chat.

pub mod chat;
pub mod limits;
pub mod live;
pub mod parse;
pub mod router;
pub mod text;

pub use chat::{
    ChatSender, ChatService, ChatStatus, HelixWhisperer, NoWhispers, WhisperResult,
    WhisperTransport, Whisperer,
};
pub use limits::{Cooldowns, Delivery, OutboundQueue, Outgoing, Priority, QUARANTINE_NOTICE_EVERY};
pub use live::{LiveGate, LiveWindow};
pub use parse::{Aliases, Arg, Command, Parsed};
pub use router::{
    ChatMessage, MAX_CHAT_DELAY, MAX_CLOCK_SKEW, MAX_REDEEM, Response, Router, TurboRequest,
};
pub use text::{Lang, Text};
