//! Backend-only draw primitive for SUIT giveaways (ADR-0023 §10).
//!
//! The host supplies the complete set of accepted entries from one locked
//! giveaway, with verdicts from the same transaction. Never accept rows or
//! eligibility from IPC. Persist the snapshot and one terminal result under
//! a unique giveaway key before announcing a winner. This crate has no I/O
//! beyond OS entropy and cannot enforce once-only execution across restarts.

pub mod store;

use std::collections::BTreeSet;

use sha2::{Digest, Sha256};
use suit_core::{DataEnvironment, Error, ErrorCode, MAX_EXACT, Result};
use suit_economy::{UserId, Verdict};

/// Public entries are free. Only monthly entries represent ticket debits.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Mode {
    Public,
    Monthly,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Stake {
    Free,
    Tickets(i64),
}

/// One immutable entry from the backend. A repeated event in a snapshot is
/// an integrity error, even if its payload matches. Deduplicate at intake.
pub struct Entry {
    pub event_id: String,
    pub user_id: UserId,
    pub verdict: Verdict,
    pub stake: Stake,
}

impl Entry {
    fn weight(&self, mode: Mode) -> Result<i64> {
        self.verdict.require()?;
        match (mode, self.stake, self.verdict) {
            (Mode::Public, Stake::Free, _) => Ok(1),
            (Mode::Monthly, _, Verdict::AllowedAsGuest) => Err(Error::new(
                ErrorCode::NotFollower,
                "Monthly draws require a follower",
            )),
            (Mode::Monthly, Stake::Tickets(n @ 1..=MAX_EXACT), Verdict::Allowed) => Ok(n),
            _ => Err(invalid("Invalid giveaway stake")),
        }
    }
}

/// One viewer owns the half-open interval up to this exclusive endpoint.
struct Range {
    user_id: UserId,
    end: i64,
}

/// Private evidence for the result row and audit log. Never forward this
/// object, internal IDs or the entry list to the overlay.
pub struct Draw {
    pub giveaway_id: String,
    pub environment: DataEnvironment,
    pub mode: Mode,
    pub winner_user_id: UserId,
    pub winner_weight: i64,
    pub total_weight: i64,
    pub roll: i64,
    pub entries_sha256: String,
    pub algorithm: &'static str,
    pub rng: &'static str,
}

/// Immutable, nonempty draw input. Only the derived ranges and digest survive
/// construction. The host retains the append-only source rows for audit.
pub struct Snapshot {
    giveaway_id: String,
    environment: DataEnvironment,
    mode: Mode,
    entries_sha256: String,
    ranges: Vec<Range>,
}

fn invalid(message: &'static str) -> Error {
    Error::new(ErrorCode::InvalidArgument, message)
}

fn hash_id(hash: &mut Sha256, id: &str) -> Result<()> {
    if id.is_empty() || id.trim() != id || id.chars().any(char::is_control) {
        return Err(invalid("Invalid giveaway or entry identifier"));
    }
    hash.update((id.len() as u64).to_be_bytes());
    hash.update(id.as_bytes());
    Ok(())
}

impl Snapshot {
    /// Canonical order is numeric internal user ID, then bytewise event ID.
    /// A bad row rejects the entire input. Dropping rows would change the odds.
    pub fn new(
        giveaway_id: String,
        environment: DataEnvironment,
        mode: Mode,
        mut entries: Vec<Entry>,
    ) -> Result<Self> {
        if entries.is_empty() {
            return Err(invalid("A draw requires at least one entry"));
        }
        let mut hash = Sha256::new();
        hash.update(b"suit-giveaway/weighted-v1\0");
        hash.update([
            match environment {
                DataEnvironment::Demo => 0,
                DataEnvironment::Production => 1,
            },
            match mode {
                Mode::Public => 0,
                Mode::Monthly => 1,
            },
        ]);
        hash_id(&mut hash, &giveaway_id)?;
        hash.update((entries.len() as u64).to_be_bytes());

        entries.sort_unstable_by(|a, b| (a.user_id, &a.event_id).cmp(&(b.user_id, &b.event_id)));
        let mut events = BTreeSet::new();
        let mut ranges: Vec<Range> = Vec::new();
        let mut total = 0_i64;
        for entry in &entries {
            if entry.user_id <= 0 {
                return Err(invalid("Invalid giveaway user ID"));
            }
            if !events.insert(&entry.event_id) {
                return Err(Error::new(
                    ErrorCode::DuplicateEvent,
                    "Duplicate giveaway event",
                ));
            }
            let weight = entry.weight(mode)?;
            total = total
                .checked_add(weight)
                .filter(|n| *n <= MAX_EXACT)
                .ok_or_else(|| {
                    Error::new(
                        ErrorCode::OutOfRange,
                        "Giveaway weight exceeds the exact integer limit",
                    )
                })?;
            hash.update(entry.user_id.to_be_bytes());
            hash_id(&mut hash, &entry.event_id)?;
            hash.update(weight.to_be_bytes());

            if let Some(last) = ranges.last_mut().filter(|r| r.user_id == entry.user_id) {
                if mode == Mode::Public {
                    return Err(Error::new(
                        ErrorCode::Conflict,
                        "Duplicate public giveaway viewer",
                    ));
                }
                last.end = total;
            } else {
                ranges.push(Range {
                    user_id: entry.user_id,
                    end: total,
                });
            }
        }
        Ok(Self {
            giveaway_id,
            environment,
            mode,
            ranges,
            entries_sha256: hex::encode(hash.finalize()),
        })
    }

    pub fn participant_count(&self) -> usize {
        self.ranges.len()
    }

    pub fn total_weight(&self) -> i64 {
        self.ranges.last().expect("nonempty snapshot").end
    }

    pub fn entries_sha256(&self) -> &str {
        &self.entries_sha256
    }

    /// Consumes the snapshot. There is deliberately no public roll, seed,
    /// alternate RNG or fallback path. Entropy failure produces no winner.
    pub fn draw(self) -> Result<Draw> {
        let roll = sample(self.total_weight() as u64, || {
            getrandom::u64().map_err(|_| Error::internal("OS randomness unavailable"))
        })?;
        Ok(self.finish(roll as i64))
    }

    fn finish(self, roll: i64) -> Draw {
        let total_weight = self.total_weight();
        let index = self.ranges.partition_point(|r| r.end <= roll);
        let winner = &self.ranges[index];
        let start = if index == 0 {
            0
        } else {
            self.ranges[index - 1].end
        };
        Draw {
            giveaway_id: self.giveaway_id,
            environment: self.environment,
            mode: self.mode,
            winner_user_id: winner.user_id,
            winner_weight: winner.end - start,
            total_weight,
            roll,
            entries_sha256: self.entries_sha256,
            algorithm: "weighted-v1",
            rng: "os",
        }
    }
}

// For a positive bound, (-bound mod 2^64) % bound is 2^64 % bound.
// Rejecting this prefix leaves an exact multiple of the bound.
fn sample(bound: u64, mut next: impl FnMut() -> Result<u64>) -> Result<u64> {
    let threshold = bound.wrapping_neg() % bound;
    loop {
        let word = next()?;
        if word >= threshold {
            return Ok(word % bound);
        }
    }
}

#[cfg(test)]
mod tests;
