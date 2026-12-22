//! SQP-034. Private, frozen Quiz rounds. Each transition and its ledger
//! effects share a transaction. The host supplies the verified live window.
mod bank;
mod play;
mod view;

use crate::{
    CoinState, RewardKind, coin_info,
    race::{proto::Phase as RacePhase, round::race_info},
};
use bank::Question;
pub use play::{cancel, guarded_step, step};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{Connection, SqliteConnection};
use std::collections::BTreeSet;
use suit_core::{Error, ErrorCode, MAX_EXACT, Millis, Result};
use suit_economy::audit::{AuditEntry, write_audit};
use suit_economy::settings::earning_enabled_at;
use suit_economy::{Op, Purpose, UserId, Verdict, debit_qc, eligibility, sub_tier, wallet_enabled};
pub use view::{View, info};

const KEY: &str = "suit_quiz_v1";

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub fee_kind: RewardKind,
    pub fee: i64,
    pub prize_kind: RewardKind,
    pub prizes: [i64; 3],
    pub lobby_seconds: i64,
    pub question_seconds: i64,
    pub reveal_seconds: i64,
    pub safety_seconds: i64,
    pub rounds: usize,
    pub shields: bool,
    pub acknowledge_advantage: bool,
}

impl Config {
    // Retain the v1 storage shape so an interrupted legacy lobby (including
    // ticket fees) can still be read and refunded after an upgrade.
    fn single_prize(&self) -> bool {
        self.fee_kind == RewardKind::Qc && matches!(self.prizes, [_, 0, 0])
    }

    fn check(&self) -> Result<()> {
        let cap = |k| if k == RewardKind::Qc { 100_000 } else { 1_000 };
        if !(0..=cap(self.fee_kind).min(10_000)).contains(&self.fee)
            || self.prizes[0] == 0
            || self
                .prizes
                .iter()
                .any(|a| !(0..=cap(self.prize_kind)).contains(a))
            || self.prizes.windows(2).any(|p| p[0] < p[1])
            || (self.fee_kind == self.prize_kind && self.fee >= self.prizes[0])
            || !(15..=600).contains(&self.lobby_seconds)
            || !(5..=180).contains(&self.question_seconds)
            || !(1..=60).contains(&self.reveal_seconds)
            || !(0..=15).contains(&self.safety_seconds)
            || !(1..=25).contains(&self.rounds)
            || (self.shields && !self.acknowledge_advantage)
        {
            return Err(invalid(
                "invalid Quiz rules or missing shield acknowledgement",
            ));
        }
        Ok(())
    }
    fn needs_wallet(&self) -> bool {
        self.prize_kind == RewardKind::Tickets
            || (self.fee > 0 && self.fee_kind == RewardKind::Tickets)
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

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum End {
    Owner,
    Offline,
    TooFew,
    Paused,
    NoCorrectAnswers,
    NoEligibleSurvivor,
}

#[derive(Serialize, Deserialize)]
struct Pilot {
    user: UserId,
    name: String,
    tier: u8,
    shields: u8,
    score: u32,
    time: i64,
    eliminated: Option<usize>,
    answer: Option<(char, Millis)>,
    paid: i64,
}

/// Bind chat effects to the observation that opened this lobby. Generations
/// restart with the process, so also compare the verification timestamp.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Observation {
    pub generation: u64,
    pub since: Millis,
}

#[derive(Serialize, Deserialize)]
struct Round {
    // Older persisted rounds lack a binding. Only cancellation is safe.
    observation: Option<Observation>,
    id: String,
    config: Config,
    phase: Phase,
    started: Millis,
    deadline: Millis,
    deck: Vec<Question>,
    used: BTreeSet<String>,
    index: usize,
    pilots: Vec<Pilot>,
    end: Option<End>,
}
impl Round {
    fn fee_event(&self, user: UserId) -> String {
        format!("quiz:{}:fee:{user}", self.id)
    }
    fn order(&self) -> Vec<usize> {
        let mut order: Vec<_> = (0..self.pilots.len()).collect();
        order.sort_by_key(|i| {
            let p = &self.pilots[*i];
            (
                std::cmp::Reverse(p.eliminated.unwrap_or(usize::MAX)),
                std::cmp::Reverse(p.score),
                p.time,
                *i,
            )
        });
        order
    }
    async fn save(&self, c: &mut SqliteConnection, now: Millis) -> Result<()> {
        let data = serde_json::to_string(self).map_err(|_| Error::internal("Quiz encoding"))?;
        sqlx::query(
            "INSERT INTO application_settings(key,value_json,updated_at) VALUES (?,?,?)
             ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        )
        .bind(KEY).bind(data).bind(now).execute(c).await.map_err(db)?;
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
                target_type: Some("quiz"),
                target_id: Some(&self.id),
                payload,
                at,
            },
        )
        .await?;
        Ok(())
    }
}

fn db(e: sqlx::Error) -> Error {
    Error::internal(format!("Quiz storage: {e}"))
}
fn invalid(s: &str) -> Error {
    Error::new(ErrorCode::InvalidArgument, s)
}
fn check_time(t: Millis) -> Result<()> {
    if !(0..=MAX_EXACT - 600_000).contains(&t) {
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
        let bad = || Error::integrity("invalid stored Quiz");
        let r: Round = serde_json::from_str(&s).map_err(|_| bad())?;
        r.config.check().map_err(|_| bad())?;
        if r.index >= r.deck.len() || r.deck.iter().any(|q| !q.valid()) {
            return Err(bad());
        }
        Ok(r)
    })
    .transpose()
}

pub(crate) async fn ensure_idle(c: &mut SqliteConnection) -> Result<()> {
    if read(c).await?.is_some_and(|r| r.phase.active()) {
        return Err(Error::new(ErrorCode::GameActive, "Quiz active"));
    }
    Ok(())
}

pub async fn open(
    c: &mut SqliteConnection,
    config: Config,
    bank: &str,
    observation: Observation,
    at: Millis,
) -> Result<View> {
    check_time(at)?;
    config.check()?;
    if !config.single_prize() {
        return Err(invalid("Quiz requires a QC entry and one prize"));
    }
    let mut tx = c.begin().await.map_err(db)?;
    let previous = read(&mut tx).await?;
    if previous.as_ref().is_some_and(|r| r.phase.active())
        || coin_info(&mut tx)
            .await?
            .is_some_and(|v| v.state == CoinState::Open)
        || race_info(&mut tx).await?.is_some_and(|v| {
            matches!(
                v.phase,
                RacePhase::Lobby | RacePhase::Countdown | RacePhase::Running
            )
        })
    {
        return Err(Error::new(ErrorCode::GameActive, "another game is active"));
    }
    if config.needs_wallet() && !wallet_enabled(&mut tx).await? {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "wallet disabled",
        ));
    }
    if !earning_enabled_at(&mut tx, config.prize_kind.earning(), at).await? {
        return Err(Error::new(ErrorCode::EarningPaused, "prizes paused"));
    }
    let mut used = previous.map(|r| r.used).unwrap_or_default();
    let deck = bank::draw(bank, &mut used, config.rounds)?;
    let r = Round {
        observation: Some(observation),
        id: uuid::Uuid::new_v4().to_string(),
        phase: Phase::Lobby,
        started: at,
        deadline: at + config.lobby_seconds * 1000,
        config,
        deck,
        used,
        index: 0,
        pilots: vec![],
        end: None,
    };
    r.save(&mut tx, at).await?;
    r.audit(
        &mut tx,
        "quiz.opened",
        "owner",
        at,
        json!({"config":r.config,"questions":r.deck.len()}),
    )
    .await?;
    tx.commit().await.map_err(db)?;
    Ok(r.view(at))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Join {
    NoQuiz,
    Quarantined,
    Ignored,
    Insufficient,
    Joined,
}

/// The router owns the message receipt and wraps this savepoint.
pub async fn join(
    c: &mut SqliteConnection,
    user: UserId,
    name: &str,
    observation: Observation,
    sent: Millis,
) -> Result<Join> {
    check_time(sent)?;
    let mut tx = c.begin().await.map_err(db)?;
    let Some(mut r) = read(&mut tx).await?.filter(|r| r.phase.active()) else {
        return Ok(Join::NoQuiz);
    };
    if !r.config.single_prize()
        || r.observation != Some(observation)
        || sent < observation.since
        || r.phase != Phase::Lobby
        || sent < r.started
        || sent >= r.deadline
        || r.pilots.len() >= 200
        || r.pilots.iter().any(|p| p.user == user)
    {
        return Ok(Join::Ignored);
    }
    match eligibility(&mut tx, user, Purpose::Minigame).await? {
        Verdict::Allowed => {}
        Verdict::Quarantined => return Ok(Join::Quarantined),
        _ => return Ok(Join::Ignored),
    }
    let tier = if r.config.shields {
        match sub_tier(&mut tx, user).await?.as_deref() {
            Some("tier1") => 1,
            Some("tier2") => 2,
            Some("tier3") => 3,
            _ => 0,
        }
    } else {
        0
    };
    if r.config.fee > 0 {
        let event = r.fee_event(user);
        let op = Op {
            event_id: &event,
            actor: "system",
            source: "minigame_fee",
            reason: None,
            at: sent,
        };
        match debit_qc(&mut tx, user, r.config.fee, op).await {
            Err(e)
                if matches!(
                    e.code,
                    ErrorCode::InsufficientQp | ErrorCode::NegativeBalance
                ) =>
            {
                return Ok(Join::Insufficient);
            }
            Err(e) => return Err(e),
            Ok(_) => {}
        }
    }
    let name = name
        .chars()
        .filter(|ch| !ch.is_control())
        .take(28)
        .collect();
    r.pilots.push(Pilot {
        user,
        name,
        tier,
        shields: tier,
        score: 0,
        time: 0,
        eliminated: None,
        answer: None,
        paid: 0,
    });
    r.save(&mut tx, sent).await?;
    tx.commit().await.map_err(db)?;
    Ok(Join::Joined)
}

#[derive(Debug, PartialEq, Eq)]
pub enum AnswerOutcome {
    // Ordinary chat must not produce receipts.
    NotPlaying,
    Ignored,
    Quarantined,
    Applied,
}

pub async fn answer(
    c: &mut SqliteConnection,
    user: UserId,
    key: char,
    sent: Millis,
    received: Millis,
    observation: Option<Observation>,
) -> Result<AnswerOutcome> {
    let mut tx = c.begin().await.map_err(db)?;
    let Some(mut r) = read(&mut tx).await? else {
        return Ok(AnswerOutcome::NotPlaying);
    };
    if !matches!(r.phase, Phase::Running | Phase::SafetyDelay) || !bank::KEYS.contains(&key) {
        return Ok(AnswerOutcome::NotPlaying);
    }
    let Some(p) = r.pilots.iter_mut().find(|p| p.user == user) else {
        return Ok(AnswerOutcome::NotPlaying);
    };
    let close = r.started + r.config.question_seconds * 1000;
    if observation.is_none_or(|o| sent < o.since || r.observation != Some(o))
        || sent < r.started
        || sent >= close
        || received < sent
        || received >= close + r.config.safety_seconds * 1000
        || p.eliminated.is_some()
        || p.answer.is_some()
    {
        return Ok(AnswerOutcome::Ignored);
    }
    match eligibility(&mut tx, user, Purpose::Minigame).await? {
        Verdict::Allowed => {}
        Verdict::Quarantined => return Ok(AnswerOutcome::Quarantined),
        _ => return Ok(AnswerOutcome::Ignored),
    }
    p.answer = Some((key, sent - r.started));
    r.save(&mut tx, received).await?;
    tx.commit().await.map_err(db)?;
    Ok(AnswerOutcome::Applied)
}
