//! Cara o Cruz (ADR-0023 §9), ported from v1 `apps/desktop/src/main/coin.ts`.
//!
//! * The streamer opens one round with a reward in QC or Tickets and a voting
//!   time. There is no entry fee.
//! * Followers vote `!cara` (heads) or `!cruz` (tails). The first vote counts;
//!   changes and repeats are ignored, and so is a message sent outside the
//!   voting window.
//! * When voting closes the side with more votes wins, and **each** voter on
//!   it gets the full reward (owner decision, 2026-12-14). A tie or an empty
//!   round pays nobody. A winner who can no longer earn (quarantined, blocked,
//!   not following) is skipped, as in v1.
//! * Rewards carry the time voting closed and the rules in force then. If that
//!   kind of earning was paused then, or is paused when the round settles,
//!   the round is cancelled without paying.
//! * Every timestamp, the closing time included, stays inside
//!   `0..=MAX_EXACT`.
//!
//! The round lives in `application_settings` under [`KEY`]; every step is one
//! transaction (a savepoint inside the caller's) with an audit entry.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{Connection, SqliteConnection};
use suit_core::{Error, ErrorCode, MAX_EXACT, Millis, Result};
use suit_economy::audit::{AuditEntry, write_audit};
use suit_economy::settings::{
    EarningKind, earning_enabled_at, earning_enabled_now, wallet_enabled,
};
use suit_economy::{Applied, Op, Purpose, UserId, Verdict, credit_qc, credit_tickets, eligibility};

/// Storage key of the current round.
pub const KEY: &str = "suit_coin_round_v1";
/// Ledger source of coin rewards (v1 `community_event`).
pub const SOURCE: &str = "community_event";
pub const MIN_SECONDS: i64 = 10;
pub const MAX_SECONDS: i64 = 180;
pub const MAX_REWARD: i64 = 1_000;
/// At most this many votes per round (v1).
pub const MAX_VOTES: usize = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoinSide {
    /// `!cara`
    Heads,
    /// `!cruz`
    Tails,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RewardKind {
    Qc,
    Tickets,
}

impl RewardKind {
    pub(crate) fn earning(self) -> EarningKind {
        match self {
            RewardKind::Qc => EarningKind::Qc,
            RewardKind::Tickets => EarningKind::Tickets,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoinState {
    Open,
    Settled,
    Cancelled,
}

/// Why a round ended without the normal settlement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoinEnd {
    Owner,
    Paused,
    PayoutFailed,
    /// The live observation the round opened in ended before it settled
    /// (owner decision, 2026-12-16: a stream drop cancels the game).
    Offline,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Round {
    id: String,
    state: CoinState,
    kind: RewardKind,
    amount: i64,
    opens_at: Millis,
    closes_at: Millis,
    /// Internal user id → first vote.
    votes: BTreeMap<UserId, CoinSide>,
    winner: Option<CoinSide>,
    awarded: i64,
    ended_at: Option<Millis>,
    end_reason: Option<CoinEnd>,
}

/// What the host, the chat and the overlay may see: counts only, never who
/// voted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoinView {
    pub id: String,
    pub state: CoinState,
    pub kind: RewardKind,
    pub amount: i64,
    pub opens_at: Millis,
    pub closes_at: Millis,
    pub heads: i64,
    pub tails: i64,
    pub winner: Option<CoinSide>,
    /// Voters paid.
    pub awarded: i64,
    pub ended_at: Option<Millis>,
    pub end_reason: Option<CoinEnd>,
}

impl Round {
    fn view(&self) -> CoinView {
        let heads = self
            .votes
            .values()
            .filter(|v| **v == CoinSide::Heads)
            .count() as i64;
        CoinView {
            id: self.id.clone(),
            state: self.state,
            kind: self.kind,
            amount: self.amount,
            opens_at: self.opens_at,
            closes_at: self.closes_at,
            heads,
            tails: self.votes.len() as i64 - heads,
            winner: self.winner,
            awarded: self.awarded,
            ended_at: self.ended_at,
            end_reason: self.end_reason,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum VoteOutcome {
    Counted,
    AlreadyVoted,
    NoRound,
    /// Sent before the round opened or after voting closed, or the round is
    /// full.
    Closed,
    /// Not a follower, quarantined or blocked: the host answers (quarantine
    /// notice) and nothing is stored.
    NotEligible(Verdict),
}

fn db_err(e: sqlx::Error) -> Error {
    Error::internal(format!("coin storage failed: {e}"))
}

fn invalid(message: &str) -> Error {
    Error::new(ErrorCode::InvalidArgument, message)
}

async fn read(conn: &mut SqliteConnection) -> Result<Option<Round>> {
    let raw: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = ?")
            .bind(KEY)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    raw.map(|s| serde_json::from_str(&s).map_err(|_| Error::integrity("invalid coin round")))
        .transpose()
}

async fn write(conn: &mut SqliteConnection, round: &Round, at: Millis) -> Result<()> {
    let value = serde_json::to_string(round).map_err(|_| Error::internal("coin round encoding"))?;
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?) \
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(KEY)
    .bind(value)
    .bind(at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(())
}

async fn audit(
    conn: &mut SqliteConnection,
    action: &str,
    actor: &str,
    id: &str,
    payload: serde_json::Value,
    at: Millis,
) -> Result<()> {
    write_audit(
        conn,
        &AuditEntry {
            action,
            actor,
            target_type: Some("coin"),
            target_id: Some(id),
            payload,
            at,
        },
    )
    .await?;
    Ok(())
}

/// The current (or last) round.
pub async fn coin_info(conn: &mut SqliteConnection) -> Result<Option<CoinView>> {
    Ok(read(conn).await?.map(|r| r.view()))
}

/// Opens a round. Refused while another is open, while that kind of earning
/// is paused, or for Tickets while the wallet is not enabled.
pub async fn open_coin(
    conn: &mut SqliteConnection,
    kind: RewardKind,
    amount: i64,
    seconds: i64,
    at: Millis,
) -> Result<CoinView> {
    if !(1..=MAX_REWARD).contains(&amount) {
        return Err(invalid("coin reward must be 1 to 1000"));
    }
    if !(MIN_SECONDS..=MAX_SECONDS).contains(&seconds) {
        return Err(invalid("invalid voting duration"));
    }
    if !(0..=MAX_EXACT - seconds * 1000).contains(&at) {
        return Err(invalid("invalid time"));
    }
    let mut tx = conn.begin().await.map_err(db_err)?;
    if read(&mut tx)
        .await?
        .is_some_and(|r| r.state == CoinState::Open)
    {
        return Err(Error::new(
            ErrorCode::GameActive,
            "a coin round is already open",
        ));
    }
    crate::lobby::ensure_can_open(&mut tx, crate::lobby::Game::Coin).await?;
    if !earning_enabled_at(&mut tx, kind.earning(), at).await? {
        return Err(Error::new(
            ErrorCode::EarningPaused,
            "that earning is paused",
        ));
    }
    if kind == RewardKind::Tickets && !wallet_enabled(&mut tx).await? {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "ticket rewards need the wallet",
        ));
    }
    let round = Round {
        id: uuid::Uuid::new_v4().to_string(),
        state: CoinState::Open,
        kind,
        amount,
        opens_at: at,
        closes_at: at + seconds * 1000,
        votes: BTreeMap::new(),
        winner: None,
        awarded: 0,
        ended_at: None,
        end_reason: None,
    };
    write(&mut tx, &round, at).await?;
    audit(
        &mut tx,
        "coin.opened",
        "owner",
        &round.id,
        json!({ "kind": kind, "amount": amount, "closesAt": round.closes_at }),
        at,
    )
    .await?;
    tx.commit().await.map_err(db_err)?;
    Ok(round.view())
}

/// One vote from a verified viewer; `sent_at` is when the chat message was
/// sent. The host receipts the message in the same transaction.
pub async fn vote_coin(
    conn: &mut SqliteConnection,
    user: UserId,
    side: CoinSide,
    sent_at: Millis,
) -> Result<VoteOutcome> {
    if user < 1 {
        return Err(invalid("invalid voter"));
    }
    let mut tx = conn.begin().await.map_err(db_err)?;
    let Some(mut round) = read(&mut tx).await?.filter(|r| r.state == CoinState::Open) else {
        return Ok(VoteOutcome::NoRound);
    };
    if sent_at < round.opens_at || sent_at >= round.closes_at {
        return Ok(VoteOutcome::Closed);
    }
    let verdict = eligibility(&mut tx, user, Purpose::Minigame).await?;
    if verdict != Verdict::Allowed {
        return Ok(VoteOutcome::NotEligible(verdict));
    }
    if round.votes.contains_key(&user) {
        return Ok(VoteOutcome::AlreadyVoted);
    }
    if round.votes.len() >= MAX_VOTES {
        return Ok(VoteOutcome::Closed);
    }
    round.votes.insert(user, side);
    write(&mut tx, &round, sent_at).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(VoteOutcome::Counted)
}

/// Cancels the open round without paying anyone.
pub async fn cancel_coin(
    conn: &mut SqliteConnection,
    id: &str,
    at: Millis,
    reason: CoinEnd,
) -> Result<CoinView> {
    let mut tx = conn.begin().await.map_err(db_err)?;
    let view = cancel_in(&mut tx, id, at, reason).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(view)
}

fn check_time(at: Millis) -> Result<()> {
    if (0..=MAX_EXACT).contains(&at) {
        Ok(())
    } else {
        Err(invalid("invalid time"))
    }
}

async fn cancel_in(
    conn: &mut SqliteConnection,
    id: &str,
    at: Millis,
    reason: CoinEnd,
) -> Result<CoinView> {
    check_time(at)?;
    let mut round = read(conn)
        .await?
        .filter(|r| r.id == id && r.state == CoinState::Open)
        .ok_or_else(|| invalid("round not open"))?;
    round.state = CoinState::Cancelled;
    round.ended_at = Some(at);
    round.end_reason = Some(reason);
    write(conn, &round, at).await?;
    let actor = if reason == CoinEnd::Owner {
        "owner"
    } else {
        "system"
    };
    audit(
        conn,
        "coin.cancelled",
        actor,
        id,
        json!({ "reason": reason }),
        at,
    )
    .await?;
    Ok(round.view())
}

/// Settles the round once voting has closed. Settling an ended round
/// returns it unchanged. All credits and the result commit together.
pub async fn settle_coin(conn: &mut SqliteConnection, id: &str, at: Millis) -> Result<CoinView> {
    let mut tx = conn.begin().await.map_err(db_err)?;
    let view = settle_in(&mut tx, id, at).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(view)
}

async fn settle_in(conn: &mut SqliteConnection, id: &str, at: Millis) -> Result<CoinView> {
    check_time(at)?;
    let mut round = read(conn)
        .await?
        .filter(|r| r.id == id)
        .ok_or_else(|| invalid("unknown round"))?;
    if round.state != CoinState::Open {
        return Ok(round.view());
    }
    if at < round.closes_at {
        return Err(invalid("voting still open"));
    }
    // Credits carry the time voting closed and the rules in force then.
    let credit_at = round.closes_at;
    // Paused when voting closed, or paused since (a late tick, a retry):
    // nobody is paid.
    if !earning_enabled_at(conn, round.kind.earning(), credit_at).await?
        || !earning_enabled_now(conn, round.kind.earning()).await?
    {
        return cancel_in(conn, id, at, CoinEnd::Paused).await;
    }
    let counts = round.view();
    let winner = match counts.heads.cmp(&counts.tails) {
        std::cmp::Ordering::Greater => Some(CoinSide::Heads),
        std::cmp::Ordering::Less => Some(CoinSide::Tails),
        std::cmp::Ordering::Equal => None,
    };
    let mut awarded = 0;
    let mut skipped = 0;
    if let Some(side) = winner {
        let voters: Vec<UserId> = round
            .votes
            .iter()
            .filter(|(_, v)| **v == side)
            .map(|(u, _)| *u)
            .collect();
        for user in voters {
            if eligibility(conn, user, Purpose::Earn).await? != Verdict::Allowed {
                skipped += 1;
                continue;
            }
            let event_id = format!("coin:{id}:{user}");
            let op = Op {
                event_id: &event_id,
                actor: "system",
                source: SOURCE,
                reason: None,
                at: credit_at,
            };
            let applied = match round.kind {
                RewardKind::Qc => credit_qc(conn, user, round.amount, op).await?,
                RewardKind::Tickets => credit_tickets(conn, user, round.amount, op).await?,
            };
            if applied != Applied::Applied {
                return Err(Error::integrity("unexpected prior coin reward"));
            }
            awarded += 1;
        }
    }
    round.state = CoinState::Settled;
    round.winner = winner;
    round.awarded = awarded;
    round.ended_at = Some(at);
    write(conn, &round, at).await?;
    audit(
        conn,
        "coin.settled",
        "system",
        id,
        json!({
            "winner": winner,
            "heads": counts.heads,
            "tails": counts.tails,
            "awarded": awarded,
            "skipped": skipped,
            "amount": round.amount,
            "kind": round.kind,
        }),
        at,
    )
    .await?;
    Ok(round.view())
}

/// The host's timer. Settles a round whose voting has closed and returns it
/// when this call ended it (for the chat announcement). A settlement that
/// fails is rolled back whole and the round is cancelled as `PayoutFailed`,
/// so a reward that was not paid is never shown or retried later.
pub async fn tick_coin(conn: &mut SqliteConnection, at: Millis) -> Result<Option<CoinView>> {
    check_time(at)?;
    let Some(round) = read(conn).await? else {
        return Ok(None);
    };
    if round.state != CoinState::Open || at < round.closes_at {
        return Ok(None);
    }
    match settle_coin(conn, &round.id, at).await {
        Ok(view) => Ok(Some(view)),
        Err(e) if e.code == ErrorCode::Internal => Err(e),
        Err(_) => Ok(Some(
            cancel_coin(conn, &round.id, at, CoinEnd::PayoutFailed).await?,
        )),
    }
}
