//! Giveaways with `!registrar` (SQP-049; ADR-0023 §10, owner decisions of
//! 2026-12-14, 2026-12-16 and 2026-12-22).
//!
//! * The streamer opens one giveaway at a time: **monthly** (followers spend
//!   Tickets) or **public** (anyone, free, once).
//! * `!registrar N` enters N Tickets of the wallet into a monthly giveaway
//!   (a bare `!registrar` enters 1). More may be added later; nothing is
//!   taken back (no `!retirar`). In a public giveaway `!registrar` is one
//!   free entry of weight 1, for followers and non-followers alike. The
//!   router accepts it only while the stream is live.
//! * Entries close by themselves at `closes_at`, or earlier when the
//!   streamer closes them. A stream drop changes nothing.
//! * The streamer then draws. Entrants who are no longer eligible
//!   (blacklisted, quarantined, or no longer following for a monthly
//!   giveaway) are left out of the snapshot and audited; their Tickets are
//!   forfeited. The winner is drawn with the OS CSPRNG, weighted by Tickets
//!   ([`crate::Snapshot`]). No eligible entry means no winner, and the
//!   Tickets stay spent.
//! * Cancelling refunds every Ticket entry exactly once.
//!
//! Every step is one transaction with an audit entry; the schema (0027)
//! refuses any other transition. The prize is a label: nothing is paid
//! from the wallet. [`View`] never shows the winner before `drawn`.

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{Connection, SqliteConnection};
use suit_core::{Error, ErrorCode, Millis, Result};
use suit_economy::audit::{AuditEntry, write_audit};
use suit_economy::{
    GIVEAWAY_ENTRY, MAX_TICKETS_PER_REQUEST, Op, Purpose, UserId, Verdict, balances, debit_tickets,
    eligibility, refund_giveaway_tickets,
};

use crate::{Entry, Mode, Snapshot, Stake};

/// Shortest and longest time a giveaway stays open.
pub const OPEN_SECONDS: (i64, i64) = (60, 62 * 24 * 3600);
pub const MAX_NAME: usize = 80;
pub const MAX_PRIZE: usize = 120;
/// Entrants listed in the console, largest first.
pub const MAX_LISTED: usize = 50;

fn db_err(e: sqlx::Error) -> Error {
    Error::internal(format!("giveaway database error: {e}"))
}

fn invalid(message: impl Into<String>) -> Error {
    Error::new(ErrorCode::InvalidArgument, message)
}

/// What the streamer fills in to open a giveaway.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewGiveaway {
    pub name: String,
    pub is_public: bool,
    pub prize_label: String,
    /// When entries close (Unix ms).
    pub closes_at: Millis,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Open,
    Closed,
    Drawn,
    Cancelled,
    NoWinner,
}

impl State {
    fn parse(s: &str) -> Result<Self> {
        Ok(match s {
            "open" => State::Open,
            "closed" => State::Closed,
            "drawn" => State::Drawn,
            "cancelled" => State::Cancelled,
            "no_winner" => State::NoWinner,
            _ => return Err(Error::integrity(format!("unknown giveaway state {s}"))),
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            State::Open => "open",
            State::Closed => "closed",
            State::Drawn => "drawn",
            State::Cancelled => "cancelled",
            State::NoWinner => "no_winner",
        }
    }

    /// Open or closed: not yet drawn or cancelled.
    pub fn active(self) -> bool {
        matches!(self, State::Open | State::Closed)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Giveaway {
    pub id: String,
    pub name: String,
    pub is_public: bool,
    pub state: State,
    pub prize_label: String,
    pub opens_at: Millis,
    pub closes_at: Millis,
    pub cancel_reason: Option<String>,
}

impl Giveaway {
    fn mode(&self) -> Mode {
        if self.is_public {
            Mode::Public
        } else {
            Mode::Monthly
        }
    }

    /// Open for `!registrar` at `at`.
    pub fn accepts(&self, at: Millis) -> bool {
        self.state == State::Open && at < self.closes_at
    }
}

type Row = (
    String,
    String,
    i64,
    String,
    String,
    i64,
    i64,
    Option<String>,
);

macro_rules! select {
    ($rest:literal) => {
        concat!(
            "SELECT id, name, is_public, state, prize_label, opens_at, closes_at, cancel_reason FROM suit_giveaways ",
            $rest
        )
    };
}

fn from_row(r: Row) -> Result<Giveaway> {
    Ok(Giveaway {
        id: r.0,
        name: r.1,
        is_public: r.2 != 0,
        state: State::parse(&r.3)?,
        prize_label: r.4,
        opens_at: r.5,
        closes_at: r.6,
        cancel_reason: r.7,
    })
}

/// The open or closed giveaway, if any.
pub async fn active(conn: &mut SqliteConnection) -> Result<Option<Giveaway>> {
    let row: Option<Row> = sqlx::query_as(select!("WHERE state IN ('open', 'closed')"))
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?;
    row.map(from_row).transpose()
}

/// The active giveaway, or else the most recent one.
pub async fn current(conn: &mut SqliteConnection) -> Result<Option<Giveaway>> {
    if let Some(g) = active(conn).await? {
        return Ok(Some(g));
    }
    let row: Option<Row> = sqlx::query_as(select!("ORDER BY updated_at DESC, rowid DESC LIMIT 1"))
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?;
    row.map(from_row).transpose()
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Giveaway> {
    let row: Option<Row> = sqlx::query_as(select!("WHERE id = ?"))
        .bind(id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?;
    row.map(from_row)
        .transpose()?
        .ok_or_else(|| Error::new(ErrorCode::NotFound, "no such giveaway"))
}

fn clean(text: &str, max: usize, what: &str) -> Result<String> {
    let t = text.trim();
    if t.is_empty() || t.chars().count() > max || t.chars().any(char::is_control) {
        return Err(invalid(format!("{what}: 1 to {max} characters")));
    }
    Ok(t.to_owned())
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
            target_type: Some("giveaway"),
            target_id: Some(id),
            payload,
            at,
        },
    )
    .await?;
    Ok(())
}

/// Opens a giveaway now. Refused with `GAME_ACTIVE` while another one is
/// open or closed (not yet drawn or cancelled).
pub async fn open(
    conn: &mut SqliteConnection,
    input: &NewGiveaway,
    actor: &str,
    at: Millis,
) -> Result<Giveaway> {
    let name = clean(&input.name, MAX_NAME, "name")?;
    let prize = clean(&input.prize_label, MAX_PRIZE, "prize")?;
    let open_for = input.closes_at.saturating_sub(at);
    if !(OPEN_SECONDS.0 * 1000..=OPEN_SECONDS.1 * 1000).contains(&open_for) {
        return Err(invalid("closing time: 1 minute to 62 days from now"));
    }
    let mut tx = conn.begin().await.map_err(db_err)?;
    if active(&mut tx).await?.is_some() {
        return Err(Error::new(
            ErrorCode::GameActive,
            "another giveaway is still open",
        ));
    }
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO suit_giveaways (id, name, is_public, state, prize_label, opens_at, closes_at, created_by, created_at, updated_at) \
         VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&name)
    .bind(i64::from(input.is_public))
    .bind(&prize)
    .bind(at)
    .bind(input.closes_at)
    .bind(actor)
    .bind(at)
    .bind(at)
    .execute(&mut *tx)
    .await
    .map_err(db_err)?;
    audit(
        &mut tx,
        "giveaway.opened",
        actor,
        &id,
        json!({ "name": name, "isPublic": input.is_public, "prize": prize, "closesAt": input.closes_at }),
        at,
    )
    .await?;
    let g = get(&mut tx, &id).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(g)
}

/// Closes entries of the open giveaway once `closes_at` has passed.
/// Returns whether it closed one now.
pub async fn close_due(conn: &mut SqliteConnection, at: Millis) -> Result<bool> {
    let mut tx = conn.begin().await.map_err(db_err)?;
    let Some(g) = active(&mut tx).await?.filter(|g| g.state == State::Open) else {
        return Ok(false);
    };
    if at < g.closes_at {
        return Ok(false);
    }
    set_state(&mut tx, &g.id, State::Closed, None, at).await?;
    audit(
        &mut tx,
        "giveaway.closed",
        "system",
        &g.id,
        json!({ "early": false }),
        at,
    )
    .await?;
    tx.commit().await.map_err(db_err)?;
    Ok(true)
}

/// The streamer closes entries before `closes_at`.
pub async fn close_now(
    conn: &mut SqliteConnection,
    id: &str,
    actor: &str,
    at: Millis,
) -> Result<Giveaway> {
    let mut tx = conn.begin().await.map_err(db_err)?;
    let g = get(&mut tx, id).await?;
    if g.state != State::Open {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "entries are not open",
        ));
    }
    if at < g.closes_at {
        sqlx::query("UPDATE suit_giveaways SET state = 'closed', closes_at = ?, updated_at = ? WHERE id = ?")
            .bind(at.max(g.opens_at + 1))
            .bind(at)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
    } else {
        set_state(&mut tx, id, State::Closed, None, at).await?;
    }
    audit(
        &mut tx,
        "giveaway.closed",
        actor,
        id,
        json!({ "early": at < g.closes_at }),
        at,
    )
    .await?;
    let g = get(&mut tx, id).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(g)
}

async fn set_state(
    conn: &mut SqliteConnection,
    id: &str,
    state: State,
    reason: Option<&str>,
    at: Millis,
) -> Result<()> {
    sqlx::query(
        "UPDATE suit_giveaways SET state = ?, cancel_reason = ?, updated_at = ? WHERE id = ?",
    )
    .bind(state.as_str())
    .bind(reason)
    .bind(at)
    .bind(id)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(())
}

/// Cancels an open or closed giveaway and refunds every Ticket entry once.
pub async fn cancel(
    conn: &mut SqliteConnection,
    id: &str,
    reason: &str,
    actor: &str,
    at: Millis,
) -> Result<Giveaway> {
    let reason = clean(reason, 200, "reason")?;
    let mut tx = conn.begin().await.map_err(db_err)?;
    let g = get(&mut tx, id).await?;
    if !g.state.active() {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "the giveaway already ended",
        ));
    }
    let charges: Vec<(i64, String, i64)> = sqlx::query_as(
        "SELECT user_id, ticket_event_id, weight FROM suit_giveaway_entries \
         WHERE giveaway_id = ? AND kind = 'tickets' ORDER BY id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await
    .map_err(db_err)?;
    let mut refunded = 0_i64;
    for (user, charge, weight) in &charges {
        refund_giveaway_tickets(&mut tx, *user, charge, at).await?;
        refunded += weight;
    }
    set_state(&mut tx, id, State::Cancelled, Some(&reason), at).await?;
    audit(
        &mut tx,
        "giveaway.cancelled",
        actor,
        id,
        json!({ "reason": reason, "refundedEntries": charges.len(), "refundedTickets": refunded }),
        at,
    )
    .await?;
    let g = get(&mut tx, id).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(g)
}

/// Result of one `!registrar`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Register {
    /// No giveaway takes entries now.
    NoGiveaway,
    /// Entered. `added` is this entry's weight; `total` the viewer's total.
    Entered {
        added: i64,
        total: i64,
    },
    /// A public giveaway takes one entry per viewer.
    AlreadyIn,
    /// The count is not 1…[`MAX_TICKETS_PER_REQUEST`] (or a count was given
    /// for a public giveaway).
    BadCount,
    NotEnoughTickets {
        have: i64,
    },
    NotEligible(Verdict),
    /// This message was already applied.
    Duplicate,
}

/// `!registrar [count]` from `user` at `at`. `event_id` is unique per chat
/// message. Call it inside the caller's transaction (the router's receipt).
pub async fn register(
    conn: &mut SqliteConnection,
    user: UserId,
    count: Option<i64>,
    event_id: &str,
    at: Millis,
) -> Result<Register> {
    let Some(g) = active(conn).await?.filter(|g| g.accepts(at)) else {
        return Ok(Register::NoGiveaway);
    };
    let exists: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM suit_giveaway_entries WHERE event_id = ?")
            .bind(event_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    if exists.is_some() {
        return Ok(Register::Duplicate);
    }
    let verdict = eligibility(
        conn,
        user,
        Purpose::Giveaway {
            public: g.is_public,
        },
    )
    .await?;
    if !verdict.is_allowed() {
        return Ok(Register::NotEligible(verdict));
    }
    let mut sp = conn.begin().await.map_err(db_err)?;
    let result = if g.is_public {
        if count.is_some() {
            Register::BadCount
        } else {
            let mine = weight_of(&mut sp, &g.id, user).await?;
            if mine > 0 {
                Register::AlreadyIn
            } else {
                insert_entry(&mut sp, event_id, &g.id, user, "free", 1, None, at).await?;
                Register::Entered { added: 1, total: 1 }
            }
        }
    } else {
        let n = count.unwrap_or(1);
        if !(1..=MAX_TICKETS_PER_REQUEST).contains(&n) {
            Register::BadCount
        } else {
            let have = balances(&mut sp, user).await?.tickets;
            if have < n {
                Register::NotEnoughTickets { have }
            } else {
                let op = Op {
                    event_id,
                    actor: "chat",
                    source: GIVEAWAY_ENTRY,
                    reason: None,
                    at,
                };
                debit_tickets(&mut sp, user, n, op).await?;
                insert_entry(
                    &mut sp,
                    event_id,
                    &g.id,
                    user,
                    "tickets",
                    n,
                    Some(event_id),
                    at,
                )
                .await?;
                let total = weight_of(&mut sp, &g.id, user).await?;
                Register::Entered { added: n, total }
            }
        }
    };
    sp.commit().await.map_err(db_err)?;
    Ok(result)
}

#[allow(clippy::too_many_arguments)]
async fn insert_entry(
    conn: &mut SqliteConnection,
    event_id: &str,
    giveaway: &str,
    user: UserId,
    kind: &str,
    weight: i64,
    ticket_event: Option<&str>,
    at: Millis,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO suit_giveaway_entries (event_id, giveaway_id, user_id, kind, weight, ticket_event_id, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(event_id)
    .bind(giveaway)
    .bind(user)
    .bind(kind)
    .bind(weight)
    .bind(ticket_event)
    .bind(at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(())
}

async fn weight_of(conn: &mut SqliteConnection, giveaway: &str, user: UserId) -> Result<i64> {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(weight), 0) FROM suit_giveaway_entries WHERE giveaway_id = ? AND user_id = ?",
    )
    .bind(giveaway)
    .bind(user)
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)
}

/// The outcome of [`draw`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outcome {
    pub state: State,
    pub winner_user_id: Option<UserId>,
    pub winner_display_name: Option<String>,
    pub participant_count: i64,
    pub total_weight: i64,
    pub excluded_count: i64,
}

/// Draws the winner of a closed giveaway, once.
pub async fn draw(
    conn: &mut SqliteConnection,
    id: &str,
    actor: &str,
    at: Millis,
) -> Result<Outcome> {
    let mut tx = conn.begin().await.map_err(db_err)?;
    let g = get(&mut tx, id).await?;
    if g.state != State::Closed {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "only a closed giveaway is drawn",
        ));
    }
    let rows: Vec<(String, i64, String, i64)> = sqlx::query_as(
        "SELECT event_id, user_id, kind, weight FROM suit_giveaway_entries WHERE giveaway_id = ? ORDER BY id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await
    .map_err(db_err)?;
    // Eligibility is read once per viewer, in this transaction.
    let mut verdicts = std::collections::BTreeMap::new();
    for (_, user, _, _) in &rows {
        if !verdicts.contains_key(user) {
            let v = eligibility(
                &mut tx,
                *user,
                Purpose::Giveaway {
                    public: g.is_public,
                },
            )
            .await?;
            verdicts.insert(*user, v);
        }
    }
    let mut entries = Vec::new();
    let mut excluded = Vec::new();
    for (event_id, user, kind, weight) in rows {
        let verdict = verdicts[&user];
        let allowed = match g.mode() {
            Mode::Public => verdict.is_allowed(),
            Mode::Monthly => verdict == Verdict::Allowed,
        };
        if !allowed {
            excluded.push((user, weight, verdict));
            continue;
        }
        let stake = if kind == "free" {
            Stake::Free
        } else {
            Stake::Tickets(weight)
        };
        entries.push(Entry {
            event_id,
            user_id: user,
            verdict,
            stake,
        });
    }
    let excluded_users: std::collections::BTreeSet<UserId> = excluded.iter().map(|e| e.0).collect();
    for (user, weight, verdict) in &excluded {
        audit(
            &mut tx,
            "giveaway.excluded",
            "system",
            id,
            json!({ "userId": user, "weight": weight, "verdict": verdict, "forfeited": !g.is_public }),
            at,
        )
        .await?;
    }
    let excluded_count = excluded_users.len() as i64;
    let outcome = if entries.is_empty() {
        sqlx::query(
            "INSERT INTO suit_giveaway_results (giveaway_id, outcome, total_weight, participant_count, excluded_count, algorithm, rng, actor, created_at) \
             VALUES (?, 'no_winner', 0, 0, ?, 'weighted-v1', 'os', ?, ?)",
        )
        .bind(id)
        .bind(excluded_count)
        .bind(actor)
        .bind(at)
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
        set_state(&mut tx, id, State::NoWinner, None, at).await?;
        Outcome {
            state: State::NoWinner,
            winner_user_id: None,
            winner_display_name: None,
            participant_count: 0,
            total_weight: 0,
            excluded_count,
        }
    } else {
        let environment = suit_economy::settings::environment(&mut tx).await?;
        let snapshot = Snapshot::new(id.to_owned(), environment, g.mode(), entries)?;
        let participants = snapshot.participant_count() as i64;
        let d = snapshot.draw()?;
        sqlx::query(
            "INSERT INTO suit_giveaway_results (giveaway_id, outcome, winner_user_id, winner_weight, total_weight, participant_count, excluded_count, roll, entries_sha256, algorithm, rng, actor, created_at) \
             VALUES (?, 'drawn', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(d.winner_user_id)
        .bind(d.winner_weight)
        .bind(d.total_weight)
        .bind(participants)
        .bind(excluded_count)
        .bind(d.roll)
        .bind(&d.entries_sha256)
        .bind(d.algorithm)
        .bind(d.rng)
        .bind(actor)
        .bind(at)
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
        set_state(&mut tx, id, State::Drawn, None, at).await?;
        let name = display_name(&mut tx, d.winner_user_id).await?;
        Outcome {
            state: State::Drawn,
            winner_user_id: Some(d.winner_user_id),
            winner_display_name: Some(name),
            participant_count: participants,
            total_weight: d.total_weight,
            excluded_count,
        }
    };
    audit(
        &mut tx,
        "giveaway.drawn",
        actor,
        id,
        json!({
            "outcome": outcome.state.as_str(),
            "winnerUserId": outcome.winner_user_id,
            "participants": outcome.participant_count,
            "totalWeight": outcome.total_weight,
            "excluded": excluded_count,
        }),
        at,
    )
    .await?;
    tx.commit().await.map_err(db_err)?;
    Ok(outcome)
}

async fn display_name(conn: &mut SqliteConnection, user: UserId) -> Result<String> {
    sqlx::query_scalar("SELECT display_name FROM users WHERE id = ?")
        .bind(user)
        .fetch_one(&mut *conn)
        .await
        .map_err(db_err)
}

/// One entrant as the console lists them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entrant {
    pub display_name: String,
    pub weight: i64,
}

/// What the console and OBS show. Never carries user ids, and never the
/// winner before `drawn` (ADR-0023 §8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub id: String,
    pub name: String,
    pub state: State,
    pub is_public: bool,
    pub prize_label: String,
    pub opens_at_ms: Millis,
    pub closes_at_ms: Millis,
    pub participant_count: i64,
    pub total_weight: i64,
    pub entry_command: &'static str,
    pub winner_display_name: Option<String>,
    pub winner_weight: Option<i64>,
    pub excluded_count: Option<i64>,
    pub cancel_reason: Option<String>,
    /// Console only: the largest entrants (the OBS snapshot drops it).
    pub entrants: Vec<Entrant>,
}

/// The view of the current giveaway (see [`current`]).
pub async fn view(conn: &mut SqliteConnection) -> Result<Option<View>> {
    let Some(g) = current(conn).await? else {
        return Ok(None);
    };
    let (participants, total): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(DISTINCT user_id), COALESCE(SUM(weight), 0) FROM suit_giveaway_entries WHERE giveaway_id = ?",
    )
    .bind(&g.id)
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)?;
    let entrants: Vec<(String, i64)> = sqlx::query_as(
        "SELECT u.display_name, SUM(e.weight) AS w FROM suit_giveaway_entries e JOIN users u ON u.id = e.user_id \
         WHERE e.giveaway_id = ? GROUP BY e.user_id ORDER BY w DESC, MIN(e.id) LIMIT ?",
    )
    .bind(&g.id)
    .bind(MAX_LISTED as i64)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    type ResultRow = (Option<i64>, Option<i64>, i64, i64, i64);
    let result: Option<ResultRow> = sqlx::query_as(
        "SELECT winner_user_id, winner_weight, participant_count, total_weight, excluded_count \
         FROM suit_giveaway_results WHERE giveaway_id = ?",
    )
    .bind(&g.id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let mut v = View {
        id: g.id.clone(),
        name: g.name.clone(),
        state: g.state,
        is_public: g.is_public,
        prize_label: g.prize_label.clone(),
        opens_at_ms: g.opens_at,
        closes_at_ms: g.closes_at,
        participant_count: participants,
        total_weight: total,
        entry_command: "!registrar",
        winner_display_name: None,
        winner_weight: None,
        excluded_count: None,
        cancel_reason: g.cancel_reason.clone(),
        entrants: entrants
            .into_iter()
            .map(|(display_name, weight)| Entrant {
                display_name,
                weight,
            })
            .collect(),
    };
    if let Some((winner, winner_weight, p, t, x)) = result {
        // The draw counts only the eligible entries.
        v.participant_count = p;
        v.total_weight = t;
        v.excluded_count = Some(x);
        if g.state == State::Drawn
            && let Some(w) = winner
        {
            v.winner_display_name = Some(display_name(conn, w).await?);
            v.winner_weight = winner_weight;
        }
    }
    Ok(Some(v))
}

/// The entrants the draw of giveaway `id` counted, largest first (at most
/// [`MAX_LISTED`]), for the OBS roulette (SQP-057). Empty until the giveaway
/// is `drawn`, so it never runs ahead of the result; entrants the draw left
/// out (audited as `giveaway.excluded`) are not listed. Names and weights
/// only, never user ids.
pub async fn drawn_entrants(conn: &mut SqliteConnection, id: &str) -> Result<Vec<Entrant>> {
    if get(conn, id).await?.state != State::Drawn {
        return Ok(Vec::new());
    }
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT u.display_name, SUM(e.weight) AS w FROM suit_giveaway_entries e JOIN users u ON u.id = e.user_id \
         WHERE e.giveaway_id = ?1 AND e.user_id NOT IN ( \
           SELECT json_extract(payload_json, '$.userId') FROM audit_logs \
           WHERE action = 'giveaway.excluded' AND target_type = 'giveaway' AND target_id = ?1) \
         GROUP BY e.user_id ORDER BY w DESC, MIN(e.id) LIMIT ?2",
    )
    .bind(id)
    .bind(MAX_LISTED as i64)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(rows
        .into_iter()
        .map(|(display_name, weight)| Entrant {
            display_name,
            weight,
        })
        .collect())
}
