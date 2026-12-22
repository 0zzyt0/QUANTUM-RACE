//! Minigame engines of SUIT - QUANTUM PLAY! (ADR-0023 §9, SQP-025).
//!
//! Each engine keeps its round in the profile database and applies every
//! effect of one step (open, vote, settle, cancel) in one transaction, through
//! the wallet API of `suit-economy`. Engines take the time of the event and
//! verified internal viewer ids from the host; they never read the clock or
//! trust the renderer. The host owns the live gate and the chat.

pub mod coin;
pub mod datahack;
pub mod entry;
pub mod lobby;
pub mod mining;
pub mod quiz;
pub mod race;

pub use coin::{
    CoinEnd, CoinSide, CoinState, CoinView, RewardKind, VoteOutcome, cancel_coin, coin_info,
    open_coin, settle_coin, tick_coin, vote_coin,
};
