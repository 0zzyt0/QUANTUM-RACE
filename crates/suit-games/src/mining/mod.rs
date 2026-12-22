//! Minería Loca (SQP-047b; ADR-0023 §9, owner decisions of 2026-12-15 and
//! 2026-12-22).
//!
//! * The streamer opens a game while the stream is live, with an entry fee
//!   in QC (0 is free), a prize and a consolation (each in QC or Tickets), a
//!   Quantanium penalty in QC, a lobby time and a round time.
//! * Followers join with `!unirse` in the lobby; the fee is charged on
//!   joining ([`crate::entry`]). Nobody joins after the lobby closes.
//! * Each round places 1 nugget, 2 Quantanium and 3 empty rocks on 6
//!   asteroids with the OS CSPRNG, anew every round. Every player still in
//!   picks one with `!1`…`!6`: the first pick counts.
//! * At the reveal:
//!   * a Quantanium pick eliminates the player and destroys
//!     `min(penaltyQc, available QC)` of theirs;
//!   * no pick eliminates the player, with no penalty;
//!   * if anyone found the nugget, the game ends: each finder gets the full
//!     prize, nobody else gets anything;
//!   * if nobody is left, the game ends with no prize;
//!   * after round 3, every survivor gets the consolation.
//! * A winner who can no longer play or earn is skipped and audited. If the
//!   reward's earning is paused, the game is cancelled instead.
//! * A cancelled game (owner, stream drop, nobody joined, paused reward)
//!   refunds every fee
//!   exactly once. Penalties already taken are not given back: a stream
//!   drop cancels what is still open, not what was already revealed.
//!
//! The game lives in `application_settings` under [`KEY`]; every step is one
//! transaction with an audit entry. Nothing secret leaves this module before
//! its reveal: [`View`] shows the rocks only at `reveal` and `finished`.

mod view;

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{Connection, SqliteConnection};
use suit_core::{Error, ErrorCode, MAX_EXACT, Millis, Result};
use suit_economy::audit::{AuditEntry, write_audit};
use suit_economy::settings::{earning_enabled_at, earning_enabled_now, wallet_enabled};
use suit_economy::{
    Op, Purpose, UserId, Verdict, balances, credit_qc, credit_tickets, debit_qc, eligibility,
};

use crate::RewardKind;
use crate::entry::{Charge, charge_fee, refund_fee};
use crate::lobby::{Game as LobbyGame, ensure_can_open};
use crate::quiz::Observation;
use crate::race::sim::{OsRng, RaceRng};
pub use view::{Rock as RockView, View, Winner};

/// Storage key of the current game.
pub const KEY: &str = "suit_mining_v1";
/// The game name in ledger ids (`mining:<id>:fee:<user>`).
pub const GAME: &str = "mining";
/// Ledger source of a Quantanium penalty: debited, given to nobody.
pub const PENALTY_SOURCE: &str = "minigame_penalty";
/// Ledger source of prizes and consolations (as Coin and Race).
pub const PRIZE_SOURCE: &str = "community_event";
pub const ASTEROIDS: usize = 6;
pub const ROUNDS: u8 = 3;
pub const MAX_FEE: i64 = 10_000;
pub const MAX_QC_REWARD: i64 = 100_000;
pub const MAX_TICKET_REWARD: i64 = 1_000;
pub const MAX_PENALTY: i64 = 100_000;
pub const LOBBY_SECONDS: (i64, i64) = (15, 600);
pub const ROUND_SECONDS: (i64, i64) = (15, 180);
/// Picks sent before the round closes still count if they arrive this late.
pub const SAFETY_MS: i64 = 3_000;
/// How long the rocks stay revealed before the next round (owner decision).
pub const REVEAL_MS: i64 = 8_000;
pub const MAX_MINERS: usize = 200;

/// A prize or consolation. A consolation of 0 pays nothing.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reward {
    pub kind: RewardKind,
    pub amount: i64,
}

impl Reward {
    fn cap(self) -> i64 {
        match self.kind {
            RewardKind::Qc => MAX_QC_REWARD,
            RewardKind::Tickets => MAX_TICKET_REWARD,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub entry_fee_qc: i64,
    pub prize: Reward,
    pub consolation: Reward,
    pub penalty_qc: i64,
    pub lobby_seconds: i64,
    pub round_seconds: i64,
}

impl Config {
    pub fn check(&self) -> Result<()> {
        let ok = (0..=MAX_FEE).contains(&self.entry_fee_qc)
            && (1..=self.prize.cap()).contains(&self.prize.amount)
            && (0..=self.consolation.cap()).contains(&self.consolation.amount)
            && (0..=MAX_PENALTY).contains(&self.penalty_qc)
            && (LOBBY_SECONDS.0..=LOBBY_SECONDS.1).contains(&self.lobby_seconds)
            && (ROUND_SECONDS.0..=ROUND_SECONDS.1).contains(&self.round_seconds)
            // A QC prize must be worth more than the fee (ADR-0023 §9).
            && !(self.prize.kind == RewardKind::Qc && self.entry_fee_qc >= self.prize.amount);
        if ok {
            Ok(())
        } else {
            Err(invalid("invalid Mining rules"))
        }
    }

    fn uses_tickets(&self) -> bool {
        self.prize.kind == RewardKind::Tickets
            || (self.consolation.kind == RewardKind::Tickets && self.consolation.amount > 0)
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Lobby,
    Running,
    SafetyDelay,
    Reveal,
    Finished,
    Cancelled,
}

impl Phase {
    pub fn active(self) -> bool {
        !matches!(self, Self::Finished | Self::Cancelled)
    }
}

/// How a game ended.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum End {
    /// Someone found the nugget.
    Nugget,
    /// Three rounds without the nugget: the survivors got the consolation.
    Consolation,
    /// Everybody was eliminated: no prize.
    AllEliminated,
    /// Cancelled by the streamer: fees refunded.
    Owner,
    /// The stream dropped or the game lost its live observation: refunded.
    Offline,
    /// Nobody joined.
    NoPlayers,
    /// The reward's earning was paused at the end: not paid, fees refunded.
    Paused,
}

impl End {
    fn cancelled(self) -> bool {
        matches!(
            self,
            Self::Owner | Self::Offline | Self::NoPlayers | Self::Paused
        )
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Rock {
    Nugget,
    Quantanium,
    Empty,
}

/// Why a player is out.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
enum Out {
    Quantanium,
    NoPick,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct Miner {
    user: UserId,
    name: String,
    fee_event: Option<String>,
    refunded: bool,
    /// The asteroid (0-based) picked this round, and when.
    pick: Option<(u8, Millis)>,
    /// The round (1-based) and reason the player went out.
    out: Option<(u8, Out)>,
    /// QC taken by a Quantanium pick.
    penalty: i64,
    found_nugget: bool,
    /// The reward paid at the end (0: none).
    paid: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Round {
    observation: Observation,
    id: String,
    config: Config,
    phase: Phase,
    opened_at: Millis,
    /// When the current phase ends.
    deadline: Millis,
    /// When the current round's picks close (Running and SafetyDelay).
    picks_close_at: Millis,
    round: u8,
    board: [Rock; ASTEROIDS],
    miners: Vec<Miner>,
    end: Option<End>,
}

impl Round {
    fn standing(&self) -> impl Iterator<Item = &Miner> {
        self.miners.iter().filter(|m| m.out.is_none())
    }

    fn new_board(&mut self) -> Result<()> {
        let mut board = [
            Rock::Nugget,
            Rock::Quantanium,
            Rock::Quantanium,
            Rock::Empty,
            Rock::Empty,
            Rock::Empty,
        ];
        // Fisher–Yates with the OS CSPRNG (no modulo bias).
        for i in (1..ASTEROIDS).rev() {
            let j = OsRng
                .below(u32::try_from(i + 1).expect("six asteroids"))
                .map_err(|e| Error::internal(e.to_string()))?;
            board.swap(i, usize::try_from(j).expect("below six"));
        }
        self.board = board;
        Ok(())
    }

    fn start_round(&mut self, round: u8, at: Millis) -> Result<()> {
        self.new_board()?;
        self.round = round;
        self.phase = Phase::Running;
        self.picks_close_at = at + self.config.round_seconds * 1000;
        self.deadline = self.picks_close_at;
        for m in &mut self.miners {
            m.pick = None;
        }
        Ok(())
    }

    async fn save(&self, c: &mut SqliteConnection, now: Millis) -> Result<()> {
        let data = serde_json::to_string(self).map_err(|_| Error::internal("Mining encoding"))?;
        sqlx::query(
            "INSERT INTO application_settings(key,value_json,updated_at) VALUES (?,?,?)
             ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        )
        .bind(KEY)
        .bind(data)
        .bind(now)
        .execute(c)
        .await
        .map_err(db)?;
        Ok(())
    }

    async fn audit(
        &self,
        c: &mut SqliteConnection,
        action: &str,
        actor: &str,
        at: Millis,
        payload: serde_json::Value,
    ) -> Result<()> {
        write_audit(
            c,
            &AuditEntry {
                action,
                actor,
                target_type: Some("mining"),
                target_id: Some(&self.id),
                payload,
                at,
            },
        )
        .await?;
        Ok(())
    }

    /// Ends the game with every fee refunded.
    async fn cancel(&mut self, c: &mut SqliteConnection, reason: End, at: Millis) -> Result<()> {
        for m in &mut self.miners {
            if let Some(charge) = &m.fee_event {
                refund_fee(c, GAME, &self.id, m.user, charge, at).await?;
                m.refunded = true;
            }
        }
        self.phase = Phase::Cancelled;
        self.end = Some(reason);
        self.deadline = at;
        let actor = if reason == End::Owner {
            "owner"
        } else {
            "system"
        };
        let refunded = self.miners.iter().filter(|m| m.refunded).count();
        self.audit(
            c,
            "mining.cancelled",
            actor,
            at,
            json!({ "reason": reason, "round": self.round, "refunded": refunded }),
        )
        .await
    }

    /// Applies this round's picks and either ends the game or shows the
    /// rocks before the next round.
    async fn reveal(&mut self, c: &mut SqliteConnection, at: Millis) -> Result<()> {
        let round = self.round;
        let board = self.board;
        let mut penalties = Vec::new();
        for m in self.miners.iter_mut().filter(|m| m.out.is_none()) {
            match m.pick.map(|(slot, _)| board[usize::from(slot)]) {
                Some(Rock::Nugget) => m.found_nugget = true,
                Some(Rock::Empty) => {}
                Some(Rock::Quantanium) => {
                    m.out = Some((round, Out::Quantanium));
                    penalties.push(m.user);
                }
                None => m.out = Some((round, Out::NoPick)),
            }
        }
        for user in penalties {
            let taken = self.penalize(c, user, at).await?;
            if let Some(m) = self.miners.iter_mut().find(|m| m.user == user) {
                m.penalty = taken;
            }
        }
        self.audit(
            c,
            "mining.revealed",
            "system",
            at,
            json!({
                "round": round,
                "board": board,
                "picks": self.miners.iter().filter(|m| m.pick.is_some()).count(),
                "standing": self.standing().count(),
            }),
        )
        .await?;
        if self.miners.iter().any(|m| m.found_nugget) {
            let finders: Vec<UserId> = self
                .miners
                .iter()
                .filter(|m| m.found_nugget)
                .map(|m| m.user)
                .collect();
            return self
                .pay(c, End::Nugget, self.config.prize, &finders, at)
                .await;
        }
        if self.standing().next().is_none() {
            return self.close(c, End::AllEliminated, at).await;
        }
        if round >= ROUNDS {
            let survivors: Vec<UserId> = self.standing().map(|m| m.user).collect();
            return self
                .pay(c, End::Consolation, self.config.consolation, &survivors, at)
                .await;
        }
        self.phase = Phase::Reveal;
        self.deadline = at + REVEAL_MS;
        Ok(())
    }

    /// Takes `min(penaltyQc, available QC)` from `user`; the QC goes nowhere.
    /// A viewer who may no longer spend (quarantined meanwhile) loses
    /// nothing, but is out all the same.
    async fn penalize(&self, c: &mut SqliteConnection, user: UserId, at: Millis) -> Result<i64> {
        if self.config.penalty_qc == 0
            || eligibility(c, user, Purpose::Spend).await? != Verdict::Allowed
        {
            return Ok(0);
        }
        let amount = self.config.penalty_qc.min(balances(c, user).await?.qc);
        if amount <= 0 {
            return Ok(0);
        }
        let event_id = format!("{GAME}:{}:penalty:{}:{user}", self.id, self.round);
        let op = Op {
            event_id: &event_id,
            actor: "system",
            source: PENALTY_SOURCE,
            reason: None,
            at,
        };
        debit_qc(c, user, amount, op).await?;
        Ok(amount)
    }

    /// Pays `reward` to each of `users` still allowed to play and earn, then
    /// finishes the game as `end`. A reward of 0 pays nobody.
    async fn pay(
        &mut self,
        c: &mut SqliteConnection,
        end: End,
        reward: Reward,
        users: &[UserId],
        at: Millis,
    ) -> Result<()> {
        if reward.amount == 0 || users.is_empty() {
            return self.close(c, end, at).await;
        }
        let kind = reward.kind.earning();
        if !earning_enabled_at(c, kind, self.picks_close_at).await?
            || !earning_enabled_now(c, kind).await?
            || (reward.kind == RewardKind::Tickets && !wallet_enabled(c).await?)
        {
            // As in the Race and the Quiz: a paused reward cancels the game
            // and refunds the fees. Penalties already revealed stay.
            self.audit(
                c,
                "mining.unpaid",
                "system",
                at,
                json!({ "end": end, "reason": "paused", "reward": reward, "winners": users.len() }),
            )
            .await?;
            return self.cancel(c, End::Paused, at).await;
        }
        let mut skipped = Vec::new();
        for &user in users {
            if eligibility(c, user, Purpose::Minigame).await? != Verdict::Allowed
                || eligibility(c, user, Purpose::Earn).await? != Verdict::Allowed
            {
                skipped.push(user);
                continue;
            }
            let event_id = format!("{GAME}:{}:reward:{user}", self.id);
            let op = Op {
                event_id: &event_id,
                actor: "system",
                source: PRIZE_SOURCE,
                reason: None,
                at: self.picks_close_at,
            };
            match reward.kind {
                RewardKind::Qc => credit_qc(c, user, reward.amount, op).await?,
                RewardKind::Tickets => credit_tickets(c, user, reward.amount, op).await?,
            };
            if let Some(m) = self.miners.iter_mut().find(|m| m.user == user) {
                m.paid = reward.amount;
            }
        }
        if !skipped.is_empty() {
            self.audit(
                c,
                "mining.skipped",
                "system",
                at,
                json!({ "users": skipped, "reason": "not eligible at settlement" }),
            )
            .await?;
        }
        self.close(c, end, at).await
    }

    async fn close(&mut self, c: &mut SqliteConnection, end: End, at: Millis) -> Result<()> {
        self.phase = Phase::Finished;
        self.end = Some(end);
        self.deadline = at;
        let paid = self.miners.iter().filter(|m| m.paid > 0).count();
        self.audit(
            c,
            "mining.finished",
            "system",
            at,
            json!({ "end": end, "round": self.round, "paid": paid }),
        )
        .await
    }
}

fn db(e: sqlx::Error) -> Error {
    Error::internal(format!("Mining storage: {e}"))
}

fn invalid(s: &str) -> Error {
    Error::new(ErrorCode::InvalidArgument, s)
}

/// Times stay well inside the exact range, with room for every deadline.
fn check_time(t: Millis) -> Result<()> {
    if !(0..=MAX_EXACT - 3_600_000).contains(&t) {
        return Err(invalid("invalid time"));
    }
    Ok(())
}

async fn read(c: &mut SqliteConnection) -> Result<Option<Round>> {
    let raw: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key=?")
            .bind(KEY)
            .fetch_optional(c)
            .await
            .map_err(db)?;
    raw.map(|s| {
        let bad = || Error::integrity("invalid stored Mining game");
        let r: Round = serde_json::from_str(&s).map_err(|_| bad())?;
        r.config.check().map_err(|_| bad())?;
        // Round 0: still in the lobby, or ended there.
        let in_round = matches!(r.phase, Phase::Running | Phase::SafetyDelay | Phase::Reveal);
        if r.round > ROUNDS || (in_round && r.round == 0) {
            return Err(bad());
        }
        Ok(r)
    })
    .transpose()
}

/// The stored game's phase, at any time (for [`crate::lobby`]).
pub(crate) async fn phase(c: &mut SqliteConnection) -> Result<Option<Phase>> {
    Ok(read(c).await?.map(|r| r.phase))
}

/// The current or last game, as the console and the overlay show it.
pub async fn info(c: &mut SqliteConnection, at: Millis) -> Result<Option<View>> {
    check_time(at)?;
    Ok(read(c).await?.map(|r| r.view(at)))
}

/// Opens a lobby bound to the live `observation`. Refused while another
/// game takes entries, while the prize's earning is paused, or for Tickets
/// while the wallet is not enabled.
pub async fn open(
    c: &mut SqliteConnection,
    config: Config,
    observation: Observation,
    at: Millis,
) -> Result<View> {
    check_time(at)?;
    config.check()?;
    let mut tx = c.begin().await.map_err(db)?;
    if read(&mut tx).await?.is_some_and(|r| r.phase.active()) {
        return Err(Error::new(ErrorCode::GameActive, "a Mining game is on"));
    }
    ensure_can_open(&mut tx, LobbyGame::Mining).await?;
    if !earning_enabled_at(&mut tx, config.prize.kind.earning(), at).await? {
        return Err(Error::new(
            ErrorCode::EarningPaused,
            "that earning is paused",
        ));
    }
    if config.uses_tickets() && !wallet_enabled(&mut tx).await? {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "ticket rewards need the wallet",
        ));
    }
    let deadline = at + config.lobby_seconds * 1000;
    let r = Round {
        observation,
        id: uuid::Uuid::new_v4().to_string(),
        config,
        phase: Phase::Lobby,
        opened_at: at,
        deadline,
        picks_close_at: deadline,
        round: 0,
        board: [Rock::Empty; ASTEROIDS],
        miners: Vec::new(),
        end: None,
    };
    r.save(&mut tx, at).await?;
    r.audit(
        &mut tx,
        "mining.opened",
        "owner",
        at,
        json!({ "config": r.config }),
    )
    .await?;
    tx.commit().await.map_err(db)?;
    Ok(r.view(at))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Join {
    /// No Mining lobby is open.
    NoGame,
    Joined,
    AlreadyJoined,
    /// Sent outside the lobby or the live observation, or the lobby is full.
    Closed,
    NotEligible(Verdict),
    NotEnoughQc,
}

/// `!unirse` from a verified viewer; `sent` is when the message was sent.
/// The fee is charged in the same transaction as the entry.
pub async fn join(
    c: &mut SqliteConnection,
    user: UserId,
    name: &str,
    observation: Observation,
    sent: Millis,
) -> Result<Join> {
    check_time(sent)?;
    if user < 1 {
        return Err(invalid("invalid viewer"));
    }
    let mut tx = c.begin().await.map_err(db)?;
    let Some(mut r) = read(&mut tx).await?.filter(|r| r.phase == Phase::Lobby) else {
        return Ok(Join::NoGame);
    };
    if r.observation != observation
        || sent < observation.since
        || sent < r.opened_at
        || sent >= r.deadline
        || r.miners.len() >= MAX_MINERS
    {
        return Ok(Join::Closed);
    }
    if r.miners.iter().any(|m| m.user == user) {
        return Ok(Join::AlreadyJoined);
    }
    let verdict = eligibility(&mut tx, user, Purpose::Minigame).await?;
    if verdict != Verdict::Allowed {
        return Ok(Join::NotEligible(verdict));
    }
    let fee_event =
        match charge_fee(&mut tx, GAME, &r.id, user, r.config.entry_fee_qc, sent).await? {
            Charge::Free => None,
            Charge::Charged(event) => Some(event),
            Charge::NotEnoughQc => return Ok(Join::NotEnoughQc),
        };
    r.miners.push(Miner {
        user,
        name: name
            .chars()
            .filter(|ch| !ch.is_control())
            .take(28)
            .collect(),
        fee_event,
        refunded: false,
        pick: None,
        out: None,
        penalty: 0,
        found_nugget: false,
        paid: 0,
    });
    r.save(&mut tx, sent).await?;
    tx.commit().await.map_err(db)?;
    Ok(Join::Joined)
}

#[derive(Debug, PartialEq, Eq)]
pub enum Pick {
    /// No round is taking picks, or the viewer is not playing. Plain chat:
    /// no receipt.
    NotPlaying,
    /// Too late, a second pick, outside the observation, or out of the game.
    Ignored,
    Quarantined,
    Applied,
}

/// `!1`…`!6` (`slot` 1..=6) from a viewer. Only the first pick of a round
/// counts; a pick sent before the round closed counts if it arrives within
/// [`SAFETY_MS`].
pub async fn pick(
    c: &mut SqliteConnection,
    user: UserId,
    slot: u8,
    sent: Millis,
    received: Millis,
    observation: Option<Observation>,
) -> Result<Pick> {
    if !(1..=6).contains(&slot) {
        return Ok(Pick::NotPlaying);
    }
    let mut tx = c.begin().await.map_err(db)?;
    let Some(mut r) = read(&mut tx).await? else {
        return Ok(Pick::NotPlaying);
    };
    if !matches!(r.phase, Phase::Running | Phase::SafetyDelay) {
        return Ok(Pick::NotPlaying);
    }
    let opened = r.picks_close_at - r.config.round_seconds * 1000;
    let close = r.picks_close_at;
    let observed = observation.filter(|o| *o == r.observation && sent >= o.since);
    let Some(m) = r.miners.iter_mut().find(|m| m.user == user) else {
        return Ok(Pick::NotPlaying);
    };
    if observed.is_none()
        || sent < opened
        || sent >= close
        || received < sent
        || received >= close + SAFETY_MS
        || m.out.is_some()
        || m.pick.is_some()
    {
        return Ok(Pick::Ignored);
    }
    match eligibility(&mut tx, user, Purpose::Minigame).await? {
        Verdict::Allowed => {}
        Verdict::Quarantined => return Ok(Pick::Quarantined),
        _ => return Ok(Pick::Ignored),
    }
    m.pick = Some((slot - 1, sent));
    r.save(&mut tx, received).await?;
    tx.commit().await.map_err(db)?;
    Ok(Pick::Applied)
}

/// Cancels the named game (the streamer's button). Every fee is refunded.
pub async fn cancel(c: &mut SqliteConnection, id: &str, at: Millis) -> Result<View> {
    check_time(at)?;
    let mut tx = c.begin().await.map_err(db)?;
    let mut r = read(&mut tx)
        .await?
        .filter(|r| r.id == id && r.phase.active())
        .ok_or_else(|| invalid("no active Mining game with this id"))?;
    r.cancel(&mut tx, End::Owner, at).await?;
    r.save(&mut tx, at).await?;
    tx.commit().await.map_err(db)?;
    Ok(r.view(at))
}

/// Advances the game at `at`. `bound` is the id the host bound to the
/// current, uninterrupted live observation; any other game is cancelled
/// and refunded (stream drop, restart). One phase per call: a late tick
/// never skips a round or its reveal.
pub async fn step(
    c: &mut SqliteConnection,
    bound: Option<&str>,
    at: Millis,
) -> Result<Option<View>> {
    check_time(at)?;
    let mut tx = c.begin().await.map_err(db)?;
    let Some(mut r) = read(&mut tx).await? else {
        return Ok(None);
    };
    if !r.phase.active() {
        return Ok(Some(r.view(at)));
    }
    if bound != Some(r.id.as_str()) {
        r.cancel(&mut tx, End::Offline, at).await?;
    } else if at < r.deadline {
        return Ok(Some(r.view(at)));
    } else {
        match r.phase {
            Phase::Lobby if r.miners.is_empty() => r.cancel(&mut tx, End::NoPlayers, at).await?,
            Phase::Lobby => {
                r.start_round(1, at)?;
                r.audit(
                    &mut tx,
                    "mining.round",
                    "system",
                    at,
                    json!({ "round": 1, "miners": r.miners.len() }),
                )
                .await?;
            }
            Phase::Running => {
                r.phase = Phase::SafetyDelay;
                r.deadline = r.picks_close_at + SAFETY_MS;
            }
            Phase::SafetyDelay => r.reveal(&mut tx, at).await?,
            Phase::Reveal => {
                let next = r.round + 1;
                r.start_round(next, at)?;
                r.audit(
                    &mut tx,
                    "mining.round",
                    "system",
                    at,
                    json!({ "round": next, "standing": r.standing().count() }),
                )
                .await?;
            }
            Phase::Finished | Phase::Cancelled => unreachable!("terminal phases handled above"),
        }
    }
    r.save(&mut tx, at).await?;
    tx.commit().await.map_err(db)?;
    Ok(Some(r.view(at)))
}

/// [`step`] for the host, with its mutex held. The live generation is read
/// after taking SQLite's write lock and again before commit: if it changed
/// meanwhile, the step is undone and the game cancelled instead, so no
/// reward is paid across a stream drop.
pub async fn guarded_step(
    pool: &sqlx::SqlitePool,
    binding: Option<(&str, u64)>,
    live: impl Fn() -> Option<u64> + Sync,
    now: impl Fn() -> Millis + Sync,
) -> Result<Option<View>> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    let generation = live();
    let bound = binding
        .filter(|(_, g)| Some(*g) == generation)
        .map(|(id, _)| id);
    let mut view = step(&mut tx, bound, now()).await?;
    if bound.is_some() && live() != generation {
        tx.rollback().await.map_err(db)?;
        tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
        view = step(&mut tx, None, now()).await?;
    }
    tx.commit().await.map_err(db)?;
    Ok(view)
}

impl End {
    /// Whether the fees were refunded.
    pub fn refunded(self) -> bool {
        self.cancelled()
    }
}
