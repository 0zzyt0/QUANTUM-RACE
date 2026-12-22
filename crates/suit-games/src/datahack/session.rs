//! Private SQLite state. Commit the public result and the ledger effect together.
use super::*;
use crate::{
    entry::{Charge, charge_fee, fee_event, refund_fee},
    lobby::{Game, ensure_can_open},
    quiz::Observation,
    race::sim::{OsRng, RaceRng},
};
use serde_json::json;
use sqlx::{Connection, SqliteConnection, SqlitePool};
use suit_economy::{
    Op, Purpose, Verdict,
    audit::{AuditEntry, write_audit},
    credit_qc, credit_tickets, eligibility,
    settings::{earning_enabled_at, earning_enabled_now},
    wallet_enabled,
};

const KEY: &str = "suit_datahack_v1";
const GAME: &str = "datahack";
const MAX_PLAYERS: usize = 200;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub rules: Rules,
    pub lobby_seconds: Millis,
    pub safety_seconds: Millis,
    pub category: String,
}

impl Config {
    fn check(&self) -> Result<()> {
        self.rules.check()?;
        if !(15..=600).contains(&self.lobby_seconds)
            || !(0..=15).contains(&self.safety_seconds)
            || self.category.chars().count() > 40
            || self.category.chars().any(char::is_control)
        {
            return Err(invalid());
        }
        Ok(())
    }
}

/// Input only. Neither a whole bank nor the entered text belongs in an audit or reply.
#[derive(Deserialize)]
#[serde(
    tag = "kind",
    content = "text",
    rename_all = "camelCase",
    deny_unknown_fields
)]
pub enum Source {
    Manual(String),
    Bank(String),
}

impl Source {
    fn choose(self) -> Result<String> {
        match self {
            Self::Manual(word) if word.len() <= 128 => normalize(&word),
            Self::Bank(raw) if raw.len() <= 1_048_576 => {
                let mut words = BTreeSet::new();
                for line in raw
                    .trim_start_matches('\u{feff}')
                    .lines()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    words.insert(normalize(line)?);
                    if words.len() > 10_000 {
                        return Err(invalid());
                    }
                }
                if words.is_empty() {
                    return Err(invalid());
                }
                let index = OsRng
                    .below(words.len() as u32)
                    .map_err(|_| Error::internal("DataHack selection unavailable"))?;
                words.into_iter().nth(index as usize).ok_or_else(invalid)
            }
            _ => Err(invalid()),
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Lobby,
    Running,
    SafetyDelay,
    Finished,
    Cancelled,
}
impl Phase {
    pub fn active(self) -> bool {
        matches!(self, Self::Lobby | Self::Running | Self::SafetyDelay)
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum End {
    Solved,
    NoWinner,
    Owner,
    Offline,
    NoPlayers,
    Paused,
    Ineligible,
}

#[derive(Serialize, Deserialize)]
struct Session {
    id: String,
    observation: Observation,
    config: Config,
    phase: Phase,
    opened: Millis,
    #[serde(with = "Round")]
    round: Round,
    names: BTreeMap<UserId, String>,
    end: Option<End>,
    decided_at: Option<Millis>,
    recent: Vec<Attempt>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Attempt {
    display_name: String,
    guess: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub id: String,
    pub phase: Phase,
    pub config: Config,
    pub end: Option<End>,
    participant_count: usize,
    active_count: usize,
    entry_cost_qc: i64,
    follower_only: bool,
    prize_label: String,
    category: String,
    remaining_ms: Millis,
    masked_pattern: String,
    wildcards_used: usize,
    wildcards_total: usize,
    wildcard_lock_remaining_ms: Millis,
    wildcard_cooldown_remaining_ms: Millis,
    revealed_letters: Vec<char>,
    recent_attempts: Vec<Attempt>,
    revealed_word: Option<String>,
    winner_display_name: Option<String>,
}

impl Session {
    fn view(&self, at: Millis) -> View {
        let r = &self.round;
        let public = r.view(at);
        let running = matches!(
            self.phase,
            Phase::Running | Phase::SafetyDelay | Phase::Finished
        );
        let (word, winner) = if self.phase == Phase::Finished {
            let name = match r.outcome() {
                Some(Outcome::Solved { user, .. }) => self.names.get(&user).cloned(),
                _ => None,
            };
            (Some(r.word.clone()), name)
        } else {
            (None, None)
        };
        let until = match self.phase {
            Phase::Lobby => self.opened + self.config.lobby_seconds * 1000,
            Phase::Running => r.deadline(),
            Phase::SafetyDelay => self.cutoff(),
            _ => 0,
        };
        let rules = self.config.rules;
        let unit = match rules.prize_kind {
            RewardKind::Qc => "QC",
            RewardKind::Tickets => "Tickets",
        };
        View {
            id: self.id.clone(),
            phase: self.phase,
            config: self.config.clone(),
            end: self.end,
            participant_count: self.names.len(),
            active_count: r.players.values().filter(|n| **n > 0).count(),
            entry_cost_qc: rules.entry_cost_qc,
            follower_only: true,
            prize_label: format!("{} {unit}", rules.prize_amount),
            category: self.config.category.clone(),
            remaining_ms: (until - at).max(0),
            masked_pattern: if running {
                public.masked_pattern
            } else {
                String::new()
            },
            wildcards_used: public.wildcards_used,
            wildcards_total: WILDCARDS,
            wildcard_lock_remaining_ms: if running {
                public.wildcard_lock_remaining_ms
            } else {
                0
            },
            wildcard_cooldown_remaining_ms: if running {
                public.wildcard_cooldown_remaining_ms
            } else {
                0
            },
            revealed_letters: public.revealed_letters.to_vec(),
            recent_attempts: self.recent.clone(),
            revealed_word: word,
            winner_display_name: winner,
        }
    }

    fn cutoff(&self) -> Millis {
        self.round.deadline() + self.config.safety_seconds * 1000
    }

    async fn save(&self, c: &mut SqliteConnection, at: Millis) -> Result<()> {
        let data =
            serde_json::to_string(self).map_err(|_| Error::internal("DataHack state encoding"))?;
        sqlx::query("INSERT INTO application_settings(key,value_json,updated_at) VALUES (?,?,?)
          ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at")
            .bind(KEY).bind(data).bind(at).execute(c).await.map_err(db)?;
        Ok(())
    }
    async fn audit(&self, c: &mut SqliteConnection, action: &str, at: Millis) -> Result<()> {
        let owner = self.end == Some(End::Owner) || self.phase == Phase::Lobby;
        let payload = json!({
            "entries": self.names.len(),
            "reason": self.end,
            "rules": self.config.rules,
            "paid": self.end == Some(End::Solved),
            "refunded": self.phase == Phase::Cancelled,
        });
        write_audit(
            c,
            &AuditEntry {
                action,
                actor: if owner { "owner" } else { "system" },
                target_type: Some(GAME),
                target_id: Some(&self.id),
                payload,
                at,
            },
        )
        .await?;
        Ok(())
    }
    async fn refund(&mut self, c: &mut SqliteConnection, reason: End, at: Millis) -> Result<()> {
        for &user in self.names.keys() {
            refund_fee(
                c,
                GAME,
                &self.id,
                user,
                &fee_event(GAME, &self.id, user),
                at,
            )
            .await?;
        }
        self.phase = Phase::Cancelled;
        self.end = Some(reason);
        self.round.word.clear();
        self.round.letters.clear();
        self.round.result = Some(Outcome::Cancelled);
        self.recent.clear();
        self.audit(c, "datahack.cancelled", at).await
    }
    async fn settle(&mut self, c: &mut SqliteConnection, at: Millis) -> Result<()> {
        let decision = self.decided_at.unwrap_or(self.round.deadline());
        let kind = self.config.rules.prize_kind;
        self.end = Some(match self.round.outcome() {
            Some(Outcome::Solved { user, .. }) => {
                if !earning_enabled_at(c, kind.earning(), decision).await?
                    || !earning_enabled_now(c, kind.earning()).await?
                    || (kind == RewardKind::Tickets && !wallet_enabled(c).await?)
                {
                    return self.refund(c, End::Paused, at).await;
                }
                if eligibility(c, user, Purpose::Minigame).await? != Verdict::Allowed
                    || eligibility(c, user, Purpose::Earn).await? != Verdict::Allowed
                {
                    return self.refund(c, End::Ineligible, at).await;
                }
                let key = format!("datahack:{}:winner", self.id);
                let op = Op {
                    actor: "system",
                    event_id: &key,
                    source: "community_event",
                    reason: None,
                    at: decision,
                };
                let amount = self.config.rules.prize_amount;
                match kind {
                    RewardKind::Qc => credit_qc(c, user, amount, op).await?,
                    RewardKind::Tickets => credit_tickets(c, user, amount, op).await?,
                };
                End::Solved
            }
            // An ordinary loss is final. No compensating ledger movement.
            Some(Outcome::NoWinner) => End::NoWinner,
            _ => return Err(Error::integrity("missing DataHack result")),
        });
        self.phase = Phase::Finished;
        self.audit(c, "datahack.finished", at).await
    }
}

fn db(e: sqlx::Error) -> Error {
    Error::internal(format!("DataHack storage: {e}"))
}
fn time(at: Millis) -> Result<()> {
    if !(0..=MAX_EXACT - 1_000_000).contains(&at) {
        return Err(invalid());
    }
    Ok(())
}

async fn read(c: &mut SqliteConnection) -> Result<Option<Session>> {
    let data: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key=?")
            .bind(KEY)
            .fetch_optional(c)
            .await
            .map_err(db)?;
    data.map(|raw| {
        let bad = || Error::integrity("invalid stored DataHack game");
        let s: Session = serde_json::from_str(&raw).map_err(|_| bad())?;
        s.config.check().map_err(|_| bad())?;
        time(s.opened).map_err(|_| bad())?;
        time(s.round.started).map_err(|_| bad())?;
        if s.round.rules != s.config.rules
            || s.names.len() > MAX_PLAYERS
            || !s.names.keys().eq(s.round.players.keys())
            || s.round.players.values().any(|&v| v > LIVES)
            || s.round.letters.len() > WILDCARDS
            || (s.phase != Phase::Cancelled
                && normalize(&s.round.word).as_ref().ok() != Some(&s.round.word))
        {
            return Err(bad());
        }
        Ok(s)
    })
    .transpose()
}

pub(crate) async fn phase(c: &mut SqliteConnection) -> Result<Option<Phase>> {
    Ok(read(c).await?.map(|s| s.phase))
}
pub async fn info(c: &mut SqliteConnection, at: Millis) -> Result<Option<View>> {
    time(at)?;
    Ok(read(c).await?.map(|s| s.view(at)))
}
pub async fn open(
    c: &mut SqliteConnection,
    config: Config,
    source: Source,
    observation: Observation,
    at: Millis,
) -> Result<View> {
    time(at)?;
    config.check()?;
    if observation.since > at {
        return Err(invalid());
    }
    let word = source.choose()?;
    let mut tx = c.begin().await.map_err(db)?;
    ensure_can_open(&mut tx, Game::DataHack).await?;
    let rules = config.rules;
    if !earning_enabled_at(&mut tx, rules.prize_kind.earning(), at).await? {
        return Err(Error::new(ErrorCode::EarningPaused, "prizes paused"));
    }
    if rules.prize_kind == RewardKind::Tickets && !wallet_enabled(&mut tx).await? {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "ticket wallet disabled",
        ));
    }
    let s = Session {
        id: uuid::Uuid::new_v4().to_string(),
        observation,
        config,
        opened: at,
        phase: Phase::Lobby,
        round: Round::new(rules, word, at, BTreeMap::new()),
        names: BTreeMap::new(),
        end: None,
        decided_at: None,
        recent: vec![],
    };
    s.save(&mut tx, at).await?;
    s.audit(&mut tx, "datahack.opened", at).await?;
    tx.commit().await.map_err(db)?;
    Ok(s.view(at))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Join {
    Joined(i64),
    Ignored,
    NotEligible(Verdict),
    NotEnoughQc(i64),
}
pub async fn join(
    c: &mut SqliteConnection,
    user: UserId,
    name: &str,
    observation: Observation,
    sent: Millis,
) -> Result<Join> {
    time(sent)?;
    let mut tx = c.begin().await.map_err(db)?;
    let Some(mut s) = read(&mut tx).await? else {
        return Ok(Join::Ignored);
    };
    if user < 1
        || s.phase != Phase::Lobby
        || observation != s.observation
        || sent < s.opened
        || sent >= s.opened + s.config.lobby_seconds * 1000
        || s.names.len() >= MAX_PLAYERS
        || s.names.contains_key(&user)
    {
        return Ok(Join::Ignored);
    }
    let verdict = eligibility(&mut tx, user, Purpose::Minigame).await?;
    if verdict != Verdict::Allowed {
        return Ok(Join::NotEligible(verdict));
    }
    let amount = s.config.rules.entry_cost_qc;
    match charge_fee(&mut tx, GAME, &s.id, user, amount, sent).await? {
        Charge::NotEnoughQc => return Ok(Join::NotEnoughQc(amount)),
        Charge::Free => return Err(invalid()),
        Charge::Charged(_) => {}
    }
    s.names.insert(
        user,
        name.chars()
            .filter(|ch| !ch.is_control())
            .take(28)
            .collect(),
    );
    s.round.players.insert(user, LIVES);
    s.save(&mut tx, sent).await?;
    tx.commit().await.map_err(db)?;
    Ok(Join::Joined(amount))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Play {
    NotPlaying,
    Ignored,
    Quarantined,
    Applied,
}
/// The outer router transaction stores the Twitch receipt before commit.
pub async fn play(
    c: &mut SqliteConnection,
    user: UserId,
    text: &str,
    sent: Millis,
    received: Millis,
    observation: Option<Observation>,
) -> Result<Play> {
    time(sent)?;
    time(received)?;
    let mut tx = c.begin().await.map_err(db)?;
    let Some(mut s) = read(&mut tx).await? else {
        return Ok(Play::NotPlaying);
    };
    if !matches!(s.phase, Phase::Running | Phase::SafetyDelay) || !s.names.contains_key(&user) {
        return Ok(Play::NotPlaying);
    }
    if Some(s.observation) != observation || received < sent || received >= s.cutoff() {
        return Ok(Play::Ignored);
    }
    match eligibility(&mut tx, user, Purpose::Minigame).await? {
        Verdict::Allowed => {}
        Verdict::Quarantined => return Ok(Play::Quarantined),
        _ => return Ok(Play::Ignored),
    }
    let action = s.round.play(user, text, sent);
    match action {
        Action::Ignored => return Ok(Play::Ignored),
        Action::Miss { remaining } => {
            // Never reflect chat text to OBS. Report the player's remaining lives.
            s.recent.insert(
                0,
                Attempt {
                    display_name: s.names[&user].clone(),
                    guess: format!("♥ {remaining}/{LIVES}"),
                },
            );
            s.recent.truncate(6);
        }
        Action::LetterUsed | Action::Solved => {}
    }
    if s.round.outcome().is_some() {
        s.decided_at = Some(sent);
    }
    s.save(&mut tx, received).await?;
    tx.commit().await.map_err(db)?;
    Ok(Play::Applied)
}

pub async fn cancel(c: &mut SqliteConnection, id: &str, at: Millis) -> Result<View> {
    time(at)?;
    let mut tx = c.begin().await.map_err(db)?;
    let mut s = read(&mut tx)
        .await?
        .filter(|s| s.id == id && s.phase.active())
        .ok_or_else(|| {
            Error::new(
                ErrorCode::InvalidStateTransition,
                "DataHack no longer active",
            )
        })?;
    s.refund(&mut tx, End::Owner, at).await?;
    s.save(&mut tx, at).await?;
    tx.commit().await.map_err(db)?;
    Ok(s.view(at))
}

async fn step(
    c: &mut SqliteConnection,
    bound: Option<(&str, u64)>,
    at: Millis,
) -> Result<Option<View>> {
    time(at)?;
    let Some(mut s) = read(c).await? else {
        return Ok(None);
    };
    if !s.phase.active() {
        return Ok(Some(s.view(at)));
    }
    if bound != Some((s.id.as_str(), s.observation.generation)) {
        s.refund(c, End::Offline, at).await?;
    } else if s.phase == Phase::Lobby {
        if at < s.opened + s.config.lobby_seconds * 1000 {
            return Ok(Some(s.view(at)));
        }
        if s.names.is_empty() {
            s.refund(c, End::NoPlayers, at).await?;
        } else {
            s.round.started = at;
            s.phase = Phase::Running;
        }
    } else if s.round.outcome().is_some() || at >= s.cutoff() {
        s.round.expire(at);
        s.settle(c, at).await?;
    } else if s.phase == Phase::Running && at >= s.round.deadline() {
        s.phase = Phase::SafetyDelay;
    } else {
        return Ok(Some(s.view(at)));
    }
    s.save(c, at).await?;
    Ok(Some(s.view(at)))
}

/// A drop between staging and committing a payment must roll it back first.
pub async fn guarded_step(
    pool: &SqlitePool,
    binding: Option<(&str, u64)>,
    live: impl Fn() -> Option<u64> + Sync,
    now: impl Fn() -> Millis + Sync,
) -> Result<Option<View>> {
    // Avoid competing with chat and other games for SQLite's writer when idle.
    // The host serializes open/cancel/tick. A restart can still have an orphan.
    if binding.is_none() {
        let mut c = pool.acquire().await.map_err(db)?;
        let view = info(&mut c, now()).await?;
        if view.as_ref().is_none_or(|v| !v.phase.active()) {
            return Ok(view);
        }
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    let generation = live();
    let bound = binding.filter(|(_, g)| Some(*g) == generation);
    let mut view = step(&mut tx, bound, now()).await?;
    if bound.is_some() && live() != generation {
        tx.rollback().await.map_err(db)?;
        tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
        view = step(&mut tx, None, now()).await?;
    }
    tx.commit().await.map_err(db)?;
    Ok(view)
}
