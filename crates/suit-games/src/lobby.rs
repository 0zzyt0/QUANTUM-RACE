//! Which minigame is on, and which one `!unirse` joins (SQP-047a).
//!
//! The chat has one `!unirse` for every minigame (owner decision,
//! 2026-12-22), so at most one game may take entries at a time. These rules
//! were spread over each engine's `open`; they live here now, so a new game
//! adds itself in one place:
//!
//! * the Quiz cannot run beside any other game;
//! * Cara o Cruz (no entries, only `!cara`/`!cruz`) may run beside a Race,
//!   as since SQP-028;
//! * every other pair is refused with `GAME_ACTIVE`.
//!
//! A new engine adds a [`Game`] variant, its arm in [`active_games`] and
//! [`open_lobby`], and calls [`ensure_can_open`] in its `open`, inside the
//! transaction that stores the new game.

use serde::Serialize;
use sqlx::SqliteConnection;
use suit_core::{Error, ErrorCode, Result};

use crate::race::proto::Phase as RacePhase;
use crate::{CoinState, coin_info, datahack, mining, quiz, race::round::race_info};

/// A minigame, as `ensure_can_open` and the `!unirse` router see it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Game {
    Coin,
    Quiz,
    Race,
    Mining,
    DataHack,
}

/// Whether `a` and `b` may be on at the same time.
fn compatible(a: Game, b: Game) -> bool {
    matches!((a, b), (Game::Coin, Game::Race) | (Game::Race, Game::Coin))
}

/// The games that are on (not yet finished or cancelled).
pub async fn active_games(conn: &mut SqliteConnection) -> Result<Vec<Game>> {
    let mut on = Vec::new();
    if coin_info(conn)
        .await?
        .is_some_and(|v| v.state == CoinState::Open)
    {
        on.push(Game::Coin);
    }
    if quiz::phase(conn).await?.is_some_and(quiz::Phase::active) {
        on.push(Game::Quiz);
    }
    if race_info(conn).await?.is_some_and(|v| {
        matches!(
            v.phase,
            RacePhase::Lobby | RacePhase::Countdown | RacePhase::Running
        )
    }) {
        on.push(Game::Race);
    }
    if mining::phase(conn)
        .await?
        .is_some_and(mining::Phase::active)
    {
        on.push(Game::Mining);
    }
    if datahack::phase(conn)
        .await?
        .is_some_and(datahack::Phase::active)
    {
        on.push(Game::DataHack);
    }
    Ok(on)
}

/// Refuses with `GAME_ACTIVE` if `game` may not open now: the same game, or
/// a game it cannot run beside, is on.
pub async fn ensure_can_open(conn: &mut SqliteConnection, game: Game) -> Result<()> {
    if let Some(other) = active_games(conn)
        .await?
        .into_iter()
        .find(|&g| g == game || !compatible(g, game))
    {
        let message = if other == game {
            "that game is already on"
        } else {
            "another game is on"
        };
        return Err(Error::new(ErrorCode::GameActive, message));
    }
    Ok(())
}

/// The game whose lobby takes `!unirse`, if any. [`ensure_can_open`]
/// keeps it to at most one. The game's own `join` still checks the send
/// time, the player and the fee.
pub async fn open_lobby(conn: &mut SqliteConnection) -> Result<Option<Game>> {
    if quiz::phase(conn).await? == Some(quiz::Phase::Lobby) {
        return Ok(Some(Game::Quiz));
    }
    if race_info(conn)
        .await?
        .is_some_and(|v| v.phase == RacePhase::Lobby)
    {
        return Ok(Some(Game::Race));
    }
    if mining::phase(conn).await? == Some(mining::Phase::Lobby) {
        return Ok(Some(Game::Mining));
    }
    if datahack::phase(conn).await? == Some(datahack::Phase::Lobby) {
        return Ok(Some(Game::DataHack));
    }
    Ok(None)
}
