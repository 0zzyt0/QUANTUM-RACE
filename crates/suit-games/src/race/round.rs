//! The money side of a race (ADR-0023 §9, owner decisions of 2026-12-16/18):
//! the lobby, entry fees, the podium payout and refunds.
//!
//! * The streamer opens a race with a prize (QC or Tickets, split 55/30/15,
//!   or La Caja for 1st only), an entry fee in QC (lower than a QC prize; 0
//!   is free) and a lobby time.
//! * Followers join with `!unirse`; the fee is charged on joining. A
//!   quarantined, blocked or non-following viewer cannot join.
//! * Entries close when the countdown starts. The simulation ([`super::sim`])
//!   runs in the host; this module only records the result.
//! * The podium is paid when the race finishes. A winner who can no longer
//!   earn is skipped (as in Coin). If that kind of earning is paused, the race
//!   is cancelled instead.
//! * A cancelled race (owner, stream drop, pause, a failure, nobody
//!   joined) pays nobody and refunds every fee exactly once.
//!
//! The round lives in `application_settings` under [`KEY`]; every step is one
//! transaction with an audit entry.

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{Connection, SqliteConnection};
use suit_core::{Error, ErrorCode, MAX_EXACT, Millis, Result};
use suit_economy::audit::{AuditEntry, write_audit};
use suit_economy::settings::{
    EarningKind, earning_enabled_at, earning_enabled_now, wallet_enabled,
};
use suit_economy::{
    Applied, MINIGAME_REFUND, Op, Purpose, UserId, Verdict, credit_qc, credit_tickets, debit_qc,
    eligibility, is_subscriber, refund_qc,
};

use super::proto::{Phase, PrizeKind, TrackSize};
use super::sim::{Entrant, MAX_PILOTS, split_prize};
use super::track::{MAX_LAPS, is_closed};

/// Storage key of the current race.
pub const KEY: &str = "suit_race_round_v1";
/// Ledger source of entry fees.
pub const FEE_SOURCE: &str = "minigame_fee";
/// Ledger source of podium prizes (as Coin rewards).
pub const PRIZE_SOURCE: &str = "community_event";
pub const MAX_QC_PRIZE: i64 = 100_000;
pub const MAX_TICKET_PRIZE: i64 = 1_000;
pub const MAX_FEE: i64 = 10_000;
pub const MIN_LOBBY_SECONDS: i64 = 15;
pub const MAX_LOBBY_SECONDS: i64 = 600;
pub const MAX_CAJA_LABEL: usize = 60;
pub use super::track::SYSTEMS;
/// The music choices besides a system's own theme (`auto`, the default).
pub const MUSIC_AUTO: &str = "auto";
pub const MUSIC_OFF: &str = "off";
/// A song of the streamer's own (SQP-045): `custom:` and its 32-hex id.
pub const MUSIC_CUSTOM_PREFIX: &str = "custom:";

/// The id of `custom:<id>`, if `music` names one of the streamer's songs.
pub fn custom_song_id(music: &str) -> Option<&str> {
    let id = music.strip_prefix(MUSIC_CUSTOM_PREFIX)?;
    (id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))).then_some(id)
}

fn one_lap() -> u8 {
    1
}

fn auto_music() -> String {
    MUSIC_AUTO.into()
}

/// What the streamer sets when opening a race.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RaceConfig {
    pub system: String,
    /// 0–4.
    pub variant: u8,
    pub size: TrackSize,
    pub prize_kind: PrizeKind,
    /// The total split 55/30/15; 0 for La Caja.
    pub prize_amount: i64,
    /// What La Caja is, as the streamer describes it.
    pub caja_label: Option<String>,
    pub entry_fee_qc: i64,
    pub lobby_seconds: i64,
    /// 1 on open routes; 1–10 on closed circuits (SQP-039). Rounds stored
    /// before laps existed read as 1.
    #[serde(default = "one_lap")]
    pub laps: u8,
    /// `auto` (the system's theme), `off`, one of [`SYSTEMS`]' themes, or
    /// `custom:<id>`, a song of the streamer's own. Presentation only: it
    /// never changes the race.
    #[serde(default = "auto_music")]
    pub music_track: String,
}

/// Why a race ended without a podium.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RaceEnd {
    Owner,
    /// The stream dropped (owner decision, 2026-12-16).
    Offline,
    Paused,
    /// The race could not be run or paid (an internal failure).
    Failed,
    /// Nobody joined before the countdown.
    NoPilots,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EntryRec {
    user: UserId,
    pilot_id: String,
    display_name: String,
    ship_id: Option<String>,
    subscriber: bool,
    /// The fee's ledger event, when one was charged.
    fee_event: Option<String>,
    refunded: bool,
}

/// One podium place as paid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Placed {
    pub rank: u8,
    pub pilot_id: String,
    pub display_name: String,
    /// QC or Tickets paid; none for La Caja.
    pub amount: Option<i64>,
    /// False when the winner could no longer earn and was skipped.
    pub paid: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Round {
    id: String,
    phase: Phase,
    config: RaceConfig,
    opens_at: Millis,
    lobby_closes_at: Millis,
    countdown_at: Option<Millis>,
    started_at: Option<Millis>,
    ended_at: Option<Millis>,
    end_reason: Option<RaceEnd>,
    entries: Vec<EntryRec>,
    podium: Vec<Placed>,
}

/// What the host and the streamer's console see. No viewer ids.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RaceView {
    pub id: String,
    pub phase: Phase,
    pub config: RaceConfig,
    pub opens_at: Millis,
    pub lobby_closes_at: Millis,
    pub countdown_at: Option<Millis>,
    pub started_at: Option<Millis>,
    pub ended_at: Option<Millis>,
    pub end_reason: Option<RaceEnd>,
    pub pilots: Vec<String>,
    pub podium: Vec<Placed>,
    /// Fees refunded when the race was cancelled.
    pub refunded: i64,
}

impl Round {
    fn view(&self) -> RaceView {
        RaceView {
            id: self.id.clone(),
            phase: self.phase,
            config: self.config.clone(),
            opens_at: self.opens_at,
            lobby_closes_at: self.lobby_closes_at,
            countdown_at: self.countdown_at,
            started_at: self.started_at,
            ended_at: self.ended_at,
            end_reason: self.end_reason,
            pilots: self
                .entries
                .iter()
                .map(|e| e.display_name.clone())
                .collect(),
            podium: self.podium.clone(),
            refunded: self.entries.iter().filter(|e| e.refunded).count() as i64,
        }
    }

    fn live(&self) -> bool {
        matches!(self.phase, Phase::Lobby | Phase::Countdown | Phase::Running)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JoinOutcome {
    Joined,
    AlreadyJoined,
    NoLobby,
    /// Sent outside the lobby window, or the grid is full.
    Closed,
    NotEligible(Verdict),
    NotEnoughQc,
}

fn db_err(e: sqlx::Error) -> Error {
    Error::internal(format!("race storage failed: {e}"))
}

fn invalid(message: &str) -> Error {
    Error::new(ErrorCode::InvalidArgument, message)
}

fn check_time(at: Millis) -> Result<()> {
    if (0..=MAX_EXACT).contains(&at) {
        Ok(())
    } else {
        Err(invalid("invalid time"))
    }
}

fn earning(kind: PrizeKind) -> Option<EarningKind> {
    match kind {
        PrizeKind::Qc => Some(EarningKind::Qc),
        PrizeKind::Tickets => Some(EarningKind::Tickets),
        PrizeKind::Caja => None,
    }
}

async fn read(conn: &mut SqliteConnection) -> Result<Option<Round>> {
    let raw: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = ?")
            .bind(KEY)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    raw.map(|s| serde_json::from_str(&s).map_err(|_| Error::integrity("invalid race round")))
        .transpose()
}

async fn write(conn: &mut SqliteConnection, round: &Round, at: Millis) -> Result<()> {
    let value = serde_json::to_string(round).map_err(|_| Error::internal("race round encoding"))?;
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
            target_type: Some("race"),
            target_id: Some(id),
            payload,
            at,
        },
    )
    .await?;
    Ok(())
}

fn check_config(c: &RaceConfig) -> Result<()> {
    if !SYSTEMS.contains(&c.system.as_str()) || c.variant > 4 {
        return Err(invalid("unknown track"));
    }
    let laps = if is_closed(&c.system) {
        1..=MAX_LAPS
    } else {
        1..=1
    };
    if !laps.contains(&c.laps) {
        return Err(invalid(
            "laps must be 1 on open routes and 1 to 10 on circuits",
        ));
    }
    let music = c.music_track.as_str();
    if music != MUSIC_AUTO
        && music != MUSIC_OFF
        && !SYSTEMS.contains(&music)
        && custom_song_id(music).is_none()
    {
        return Err(invalid("unknown music track"));
    }
    match c.prize_kind {
        PrizeKind::Qc if !(1..=MAX_QC_PRIZE).contains(&c.prize_amount) => {
            return Err(invalid("QC prize must be 1 to 100000"));
        }
        PrizeKind::Tickets if !(1..=MAX_TICKET_PRIZE).contains(&c.prize_amount) => {
            return Err(invalid("ticket prize must be 1 to 1000"));
        }
        PrizeKind::Caja => {
            let label = c.caja_label.as_deref().map(str::trim).unwrap_or("");
            if c.prize_amount != 0
                || label.is_empty()
                || label.chars().count() > MAX_CAJA_LABEL
                || label.chars().any(char::is_control)
            {
                return Err(invalid("La Caja needs a short label and no amount"));
            }
        }
        _ => {}
    }
    if c.prize_kind != PrizeKind::Caja && c.caja_label.is_some() {
        return Err(invalid("only La Caja has a label"));
    }
    if !(0..=MAX_FEE).contains(&c.entry_fee_qc) {
        return Err(invalid("entry fee must be 0 to 10000 QC"));
    }
    if c.prize_kind == PrizeKind::Qc && c.entry_fee_qc >= c.prize_amount {
        return Err(invalid("the entry fee must be lower than the prize"));
    }
    if !(MIN_LOBBY_SECONDS..=MAX_LOBBY_SECONDS).contains(&c.lobby_seconds) {
        return Err(invalid("invalid lobby time"));
    }
    Ok(())
}

/// The current (or last) race.
pub async fn race_info(conn: &mut SqliteConnection) -> Result<Option<RaceView>> {
    Ok(read(conn).await?.map(|r| r.view()))
}

/// Opens a lobby. Refused while another race is live, while the prize's
/// earning is paused, or for Tickets while the wallet is not enabled.
pub async fn open_race(
    conn: &mut SqliteConnection,
    config: RaceConfig,
    at: Millis,
) -> Result<RaceView> {
    check_config(&config)?;
    if !(0..=MAX_EXACT - config.lobby_seconds * 1000).contains(&at) {
        return Err(invalid("invalid time"));
    }
    let mut tx = conn.begin().await.map_err(db_err)?;
    crate::quiz::ensure_idle(&mut tx).await?;
    if read(&mut tx).await?.is_some_and(|r| r.live()) {
        return Err(Error::new(ErrorCode::GameActive, "a race is already on"));
    }
    if let Some(kind) = earning(config.prize_kind)
        && !earning_enabled_at(&mut tx, kind, at).await?
    {
        return Err(Error::new(
            ErrorCode::EarningPaused,
            "that earning is paused",
        ));
    }
    if config.prize_kind == PrizeKind::Tickets && !wallet_enabled(&mut tx).await? {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "ticket prizes need the wallet",
        ));
    }
    let round = Round {
        id: uuid::Uuid::new_v4().to_string(),
        phase: Phase::Lobby,
        opens_at: at,
        lobby_closes_at: at + config.lobby_seconds * 1000,
        config,
        countdown_at: None,
        started_at: None,
        ended_at: None,
        end_reason: None,
        entries: Vec::new(),
        podium: Vec::new(),
    };
    write(&mut tx, &round, at).await?;
    audit(
        &mut tx,
        "race.opened",
        "owner",
        &round.id,
        json!({ "config": round.config, "lobbyClosesAt": round.lobby_closes_at }),
        at,
    )
    .await?;
    tx.commit().await.map_err(db_err)?;
    Ok(round.view())
}

/// `!unirse` from a verified viewer; `sent_at` is when the message was sent.
/// The fee is charged in the same transaction as the entry. Subscribers
/// (any tier, from the synced subscription status) start with a shield.
pub async fn join_race(
    conn: &mut SqliteConnection,
    user: UserId,
    display_name: &str,
    ship_id: Option<&str>,
    sent_at: Millis,
) -> Result<JoinOutcome> {
    if user < 1 {
        return Err(invalid("invalid viewer"));
    }
    check_time(sent_at)?;
    let mut tx = conn.begin().await.map_err(db_err)?;
    let Some(mut round) = read(&mut tx).await?.filter(|r| r.phase == Phase::Lobby) else {
        return Ok(JoinOutcome::NoLobby);
    };
    if sent_at < round.opens_at || sent_at >= round.lobby_closes_at {
        return Ok(JoinOutcome::Closed);
    }
    if round.entries.iter().any(|e| e.user == user) {
        return Ok(JoinOutcome::AlreadyJoined);
    }
    if round.entries.len() >= MAX_PILOTS {
        return Ok(JoinOutcome::Closed);
    }
    let verdict = eligibility(&mut tx, user, Purpose::Minigame).await?;
    if verdict != Verdict::Allowed {
        return Ok(JoinOutcome::NotEligible(verdict));
    }
    let fee = round.config.entry_fee_qc;
    let fee_event = (fee > 0).then(|| format!("race:{}:fee:{user}", round.id));
    if let Some(event_id) = &fee_event {
        let op = Op {
            event_id,
            actor: "system",
            source: FEE_SOURCE,
            reason: None,
            at: sent_at,
        };
        match debit_qc(&mut tx, user, fee, op).await {
            // A replay means this fee is already charged: the entry stands.
            Ok(Applied::Applied | Applied::Duplicate) => {}
            Err(e) if e.code == ErrorCode::InsufficientQp => return Ok(JoinOutcome::NotEnoughQc),
            Err(e) => return Err(e),
        }
    }
    let subscriber = is_subscriber(&mut tx, user).await?;
    let name: String = display_name
        .chars()
        .filter(|c| !c.is_control())
        .take(28)
        .collect();
    round.entries.push(EntryRec {
        user,
        pilot_id: format!("p{}", round.entries.len() + 1),
        display_name: name,
        ship_id: ship_id.map(|s| s.chars().take(24).collect()),
        subscriber,
        fee_event,
        refunded: false,
    });
    write(&mut tx, &round, sent_at).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(JoinOutcome::Joined)
}

/// Closes entries and starts the 10 s countdown. Returns the entrants for
/// the simulation. With nobody in, the race is cancelled (`NoPilots`) and
/// the result is empty.
pub async fn start_countdown(
    conn: &mut SqliteConnection,
    id: &str,
    at: Millis,
) -> Result<(RaceView, Vec<Entrant>)> {
    check_time(at)?;
    let mut tx = conn.begin().await.map_err(db_err)?;
    let mut round = read(&mut tx)
        .await?
        .filter(|r| r.id == id && r.phase == Phase::Lobby)
        .ok_or_else(|| invalid("race not in lobby"))?;
    if round.entries.is_empty() {
        let view = cancel_in(&mut tx, id, at, RaceEnd::NoPilots).await?;
        tx.commit().await.map_err(db_err)?;
        return Ok((view, Vec::new()));
    }
    round.phase = Phase::Countdown;
    round.countdown_at = Some(at);
    write(&mut tx, &round, at).await?;
    audit(
        &mut tx,
        "race.countdown",
        "system",
        id,
        json!({ "pilots": round.entries.len() }),
        at,
    )
    .await?;
    tx.commit().await.map_err(db_err)?;
    let entrants = round
        .entries
        .iter()
        .map(|e| Entrant {
            pilot_id: e.pilot_id.clone(),
            display_name: e.display_name.clone(),
            ship_id: e.ship_id.clone(),
            subscriber: e.subscriber,
        })
        .collect();
    Ok((round.view(), entrants))
}

/// The countdown is over and the simulation runs.
pub async fn mark_running(conn: &mut SqliteConnection, id: &str, at: Millis) -> Result<RaceView> {
    check_time(at)?;
    let mut tx = conn.begin().await.map_err(db_err)?;
    let mut round = read(&mut tx)
        .await?
        .filter(|r| r.id == id && r.phase == Phase::Countdown)
        .ok_or_else(|| invalid("race not in countdown"))?;
    round.phase = Phase::Running;
    round.started_at = Some(at);
    write(&mut tx, &round, at).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(round.view())
}

/// Cancels a live race and refunds every fee exactly once.
pub async fn cancel_race(
    conn: &mut SqliteConnection,
    id: &str,
    at: Millis,
    reason: RaceEnd,
) -> Result<RaceView> {
    let mut tx = conn.begin().await.map_err(db_err)?;
    let view = cancel_in(&mut tx, id, at, reason).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(view)
}

async fn cancel_in(
    conn: &mut SqliteConnection,
    id: &str,
    at: Millis,
    reason: RaceEnd,
) -> Result<RaceView> {
    check_time(at)?;
    let mut round = read(conn)
        .await?
        .filter(|r| r.id == id && r.live())
        .ok_or_else(|| invalid("race not live"))?;
    for e in &mut round.entries {
        let Some(charge) = &e.fee_event else { continue };
        let event_id = format!("race:{id}:refund:{}", e.user);
        let op = Op {
            event_id: &event_id,
            actor: "system",
            source: MINIGAME_REFUND,
            reason: None,
            at,
        };
        // `Duplicate`: this very refund was already written. Another
        // refund of the charge is a Conflict and still fails.
        refund_qc(conn, e.user, charge, op).await?;
        e.refunded = true;
    }
    round.phase = Phase::Cancelled;
    round.ended_at = Some(at);
    round.end_reason = Some(reason);
    round.podium.clear();
    write(conn, &round, at).await?;
    let actor = if reason == RaceEnd::Owner {
        "owner"
    } else {
        "system"
    };
    audit(
        conn,
        "race.cancelled",
        actor,
        id,
        json!({ "reason": reason, "refunded": round.view().refunded }),
        at,
    )
    .await?;
    Ok(round.view())
}

/// Records the finish order (pilot ids, 1st first) and pays the podium.
/// Finishing an ended race returns it unchanged. If the prize's earning is
/// paused, the race is cancelled and refunded instead.
pub async fn finish_race(
    conn: &mut SqliteConnection,
    id: &str,
    order: &[String],
    at: Millis,
) -> Result<RaceView> {
    let mut tx = conn.begin().await.map_err(db_err)?;
    let view = finish_in(&mut tx, id, order, at).await?;
    tx.commit().await.map_err(db_err)?;
    Ok(view)
}

async fn finish_in(
    conn: &mut SqliteConnection,
    id: &str,
    order: &[String],
    at: Millis,
) -> Result<RaceView> {
    check_time(at)?;
    let mut round = read(conn)
        .await?
        .filter(|r| r.id == id)
        .ok_or_else(|| invalid("unknown race"))?;
    if !round.live() {
        return Ok(round.view());
    }
    if round.phase != Phase::Running {
        return Err(invalid("race not running"));
    }
    let mut seen = std::collections::HashSet::new();
    let known = order.len() == round.entries.len()
        && order
            .iter()
            .all(|p| seen.insert(p) && round.entries.iter().any(|e| &e.pilot_id == p));
    if !known {
        return Err(invalid("the finish order must list every pilot once"));
    }
    let kind = round.config.prize_kind;
    if let Some(k) = earning(kind)
        && (!earning_enabled_at(conn, k, at).await? || !earning_enabled_now(conn, k).await?)
    {
        return cancel_in(conn, id, at, RaceEnd::Paused).await;
    }
    let shares = match kind {
        PrizeKind::Caja => vec![0],
        _ => split_prize(round.config.prize_amount, order.len()),
    };
    let mut podium = Vec::new();
    for (i, pilot) in order.iter().take(shares.len()).enumerate() {
        let entry = round
            .entries
            .iter()
            .find(|e| &e.pilot_id == pilot)
            .expect("checked above");
        let rank = u8::try_from(i + 1).expect("podium");
        let paid = eligibility(conn, entry.user, Purpose::Earn).await? == Verdict::Allowed;
        if paid && kind != PrizeKind::Caja {
            let event_id = format!("race:{id}:prize:{rank}");
            let op = Op {
                event_id: &event_id,
                actor: "system",
                source: PRIZE_SOURCE,
                reason: None,
                at,
            };
            // `Duplicate`: this prize was already credited with the same
            // amount (a different one is a Conflict and still fails).
            match kind {
                PrizeKind::Qc => credit_qc(conn, entry.user, shares[i], op).await?,
                _ => credit_tickets(conn, entry.user, shares[i], op).await?,
            };
        }
        podium.push(Placed {
            rank,
            pilot_id: pilot.clone(),
            display_name: entry.display_name.clone(),
            amount: (kind != PrizeKind::Caja).then_some(shares[i]),
            paid,
        });
    }
    if kind == PrizeKind::Caja
        && let Some(first) = podium.first()
        && first.paid
    {
        let winner = round
            .entries
            .iter()
            .find(|e| e.pilot_id == first.pilot_id)
            .expect("checked above");
        audit(
            conn,
            "race.caja_claim",
            "system",
            id,
            json!({ "userId": winner.user, "label": round.config.caja_label }),
            at,
        )
        .await?;
    }
    round.phase = Phase::Finished;
    round.ended_at = Some(at);
    round.podium = podium;
    write(conn, &round, at).await?;
    audit(
        conn,
        "race.finished",
        "system",
        id,
        json!({ "order": order, "podium": round.podium, "kind": kind }),
        at,
    )
    .await?;
    Ok(round.view())
}

/// The running race and this viewer's pilot in it, for `!turbo`.
pub async fn pilot_of(
    conn: &mut SqliteConnection,
    user: UserId,
) -> Result<Option<(String, String)>> {
    Ok(read(conn)
        .await?
        .filter(|r| r.phase == Phase::Running)
        .and_then(|r| {
            let pilot = r.entries.iter().find(|e| e.user == user)?.pilot_id.clone();
            Some((r.id, pilot))
        }))
}

/// Cancels a race left live by an earlier run of the app (a crash or a
/// restart mid-race): its simulation is gone, so it counts as a drop.
pub async fn cancel_stale_race(
    conn: &mut SqliteConnection,
    at: Millis,
) -> Result<Option<RaceView>> {
    let Some(round) = read(conn).await?.filter(Round::live) else {
        return Ok(None);
    };
    Ok(Some(
        cancel_race(conn, &round.id, at, RaceEnd::Offline).await?,
    ))
}
