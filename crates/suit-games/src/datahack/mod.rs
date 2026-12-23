//! DataHack (ADR-0023 §9). Only a public projection can leave the host.
//! The caller verifies follower status and owns the wallet and chat receipts.

mod session;
pub use session::*;

use crate::RewardKind;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use suit_core::{Error, ErrorCode, MAX_EXACT, Millis, Result};
use suit_economy::UserId;

pub const LIVES: u8 = 2;
pub const WILDCARDS: usize = 3;
pub const DURATION_MS: Millis = 300_000;
pub const LETTER_DELAY_MS: Millis = 90_000;

fn invalid() -> Error {
    Error::new(ErrorCode::InvalidArgument, "invalid DataHack settings")
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rules {
    pub entry_cost_qc: i64,
    pub prize_kind: RewardKind,
    pub prize_amount: i64,
}

impl Rules {
    pub fn check(&self) -> Result<()> {
        let cap = match self.prize_kind {
            RewardKind::Qc => 100_000,
            RewardKind::Tickets => 1_000,
        };
        if !(1..=10_000).contains(&self.entry_cost_qc)
            || !(1..=cap).contains(&self.prize_amount)
            || (self.prize_kind == RewardKind::Qc && self.entry_cost_qc >= self.prize_amount)
        {
            return Err(invalid());
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Command<'a> {
    Guess(&'a str),
    Letter(char),
}

fn letter(c: char) -> Option<char> {
    match c {
        'a'..='z' | 'A'..='Z' => Some(c.to_ascii_uppercase()),
        'Á' | 'á' => Some('A'),
        'É' | 'é' => Some('E'),
        'Í' | 'í' => Some('I'),
        'Ó' | 'ó' => Some('O'),
        'Ú' | 'ú' | 'Ü' | 'ü' => Some('U'),
        'Ñ' | 'ñ' => Some('Ñ'),
        _ => None,
    }
}

impl<'a> Command<'a> {
    pub fn parse(raw: &'a str) -> Option<Self> {
        let mut tokens = raw.split_whitespace();
        let (cmd, value) = (tokens.next()?, tokens.next()?);
        if tokens.next().is_some() {
            return None;
        }
        if cmd.eq_ignore_ascii_case("!hack") && value.chars().all(|c| letter(c).is_some()) {
            return Some(Self::Guess(value));
        }
        if cmd.eq_ignore_ascii_case("!letra") {
            let mut chars = value.chars();
            let ch = letter(chars.next()?)?;
            return chars.next().is_none().then_some(Self::Letter(ch));
        }
        None
    }
}

/// Chat receipts must be checked by the host before forwarding a command.
/// Processing order decides the first correct guess. The send time controls
/// the answer window, and delivery grace never extends that window.
#[derive(Serialize, Deserialize)]
#[serde(remote = "Self")]
pub struct Round {
    rules: Rules,
    word: String,
    started: Millis,
    players: BTreeMap<UserId, u8>,
    letters: Vec<char>,
    last_letter: Option<Millis>,
    result: Option<Outcome>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub enum Outcome {
    Solved {
        user: UserId,
        kind: RewardKind,
        amount: i64,
    },
    NoWinner,
    Cancelled,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Action {
    Ignored,
    LetterUsed,
    Miss { remaining: u8 },
    Solved,
}

/// No private player ids, raw guesses or answer fields during play.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicView<'a> {
    pub participant_count: usize,
    pub remaining_ms: Millis,
    pub masked_pattern: String,
    pub wildcards_used: usize,
    pub wildcards_total: usize,
    pub wildcard_lock_remaining_ms: Millis,
    pub wildcard_cooldown_remaining_ms: Millis,
    pub revealed_letters: &'a [char],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revealed_word: Option<&'a str>,
}

fn normalize(raw: &str) -> Result<String> {
    let word: String = raw
        .trim()
        .chars()
        .map(letter)
        .collect::<Option<_>>()
        .ok_or_else(invalid)?;
    if !(4..=32).contains(&word.chars().count())
        || word.chars().collect::<BTreeSet<_>>().len() <= WILDCARDS
    {
        return Err(invalid());
    }
    Ok(word)
}

impl Round {
    /// Start with the paid lobby roster. At least one position stays masked
    /// even if all three distinct global hints hit.
    pub fn start(rules: Rules, word: &str, roster: &[UserId], started: Millis) -> Result<Self> {
        rules.check()?;
        if !(0..=MAX_EXACT - DURATION_MS - LETTER_DELAY_MS).contains(&started)
            || roster.is_empty()
            || roster.iter().any(|id| *id <= 0)
        {
            return Err(invalid());
        }
        let word = normalize(word)?;
        let players: BTreeMap<_, _> = roster.iter().map(|&id| (id, LIVES)).collect();
        if players.len() != roster.len() {
            return Err(invalid());
        }
        Ok(Self::new(rules, word, started, players))
    }

    fn new(rules: Rules, word: String, started: Millis, players: BTreeMap<UserId, u8>) -> Self {
        Self {
            rules,
            word,
            started,
            players,
            letters: vec![],
            last_letter: None,
            result: None,
        }
    }

    pub fn lives(&self, user: UserId) -> Option<u8> {
        self.players.get(&user).copied()
    }

    pub fn outcome(&self) -> Option<Outcome> {
        self.result
    }

    pub fn deadline(&self) -> Millis {
        self.started + DURATION_MS
    }

    pub fn play(&mut self, user: UserId, text: &str, sent: Millis) -> Action {
        if self.result.is_some() || !(self.started..self.deadline()).contains(&sent) {
            return Action::Ignored;
        }
        let Some(lives) = self.players.get_mut(&user) else {
            return Action::Ignored;
        };
        if *lives == 0 {
            return Action::Ignored;
        }
        match Command::parse(text) {
            Some(Command::Letter(ch))
                if self.letters.len() < WILDCARDS
                    && sent >= self.last_letter.unwrap_or(self.started) + LETTER_DELAY_MS
                    && !self.letters.contains(&ch) =>
            {
                self.last_letter = Some(sent);
                self.letters.push(ch);
                Action::LetterUsed
            }
            Some(Command::Guess(raw)) => {
                if raw.chars().filter_map(letter).eq(self.word.chars()) {
                    self.result = Some(Outcome::Solved {
                        user,
                        kind: self.rules.prize_kind,
                        amount: self.rules.prize_amount,
                    });
                    Action::Solved
                } else {
                    *lives -= 1;
                    let remaining = *lives;
                    if self.players.values().all(|&n| n == 0) {
                        self.result = Some(Outcome::NoWinner);
                    }
                    Action::Miss { remaining }
                }
            }
            _ => Action::Ignored,
        }
    }

    /// The host calls this after accepting all on-time deliveries.
    pub fn expire(&mut self, now: Millis) {
        if now >= self.deadline() {
            self.result.get_or_insert(Outcome::NoWinner);
        }
    }

    pub fn cancel(&mut self) {
        self.result.get_or_insert(Outcome::Cancelled);
    }

    pub fn view(&self, now: Millis) -> PublicView<'_> {
        let active = self.result.is_none();
        let hints = active && self.letters.len() < WILDCARDS;
        let remaining = |until: Millis| until.saturating_sub(now.max(self.started)).max(0);
        let reveal = matches!(
            self.result,
            Some(Outcome::Solved { .. } | Outcome::NoWinner)
        );
        PublicView {
            participant_count: self.players.len(),
            remaining_ms: if active {
                remaining(self.deadline())
            } else {
                0
            },
            masked_pattern: self
                .word
                .chars()
                .map(|c| if self.letters.contains(&c) { c } else { '_' })
                .collect(),
            wildcards_used: self.letters.len(),
            wildcards_total: WILDCARDS,
            wildcard_lock_remaining_ms: if hints && self.last_letter.is_none() {
                remaining(self.started + LETTER_DELAY_MS)
            } else {
                0
            },
            wildcard_cooldown_remaining_ms: self
                .last_letter
                .filter(|_| hints)
                .map_or(0, |t| remaining(t + LETTER_DELAY_MS)),
            revealed_letters: &self.letters,
            revealed_word: reveal.then_some(&self.word),
        }
    }
}
