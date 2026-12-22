//! The public view of a Mining game: the shape of the shared
//! `MiningOverlayPayload` (packages/suit-renderers), which the console reads
//! too. User ids never leave Rust, and the rocks stay `hidden` until the
//! reveal.

use super::*;

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Rock {
    slot: u8,
    label: String,
    /// Players who picked this asteroid this round (their picks are public
    /// chat anyway).
    miners_count: usize,
    instability_pct: u8,
    /// `hidden` until `reveal`/`finished`, then `gold`, `quantanium` or `empty`.
    content: &'static str,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Winner {
    display_name: String,
    reward_qc: i64,
    reward_amount: i64,
    reward_kind: RewardKind,
    is_consolation: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub id: String,
    pub phase: Phase,
    pub end: Option<End>,
    pub config: Config,
    round: u8,
    total_rounds: u8,
    participant_count: usize,
    remaining_ms: Millis,
    pot_qc: i64,
    prize_kind: RewardKind,
    prize_amount: i64,
    penalty_qc: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    survivor_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    eliminated_count: Option<usize>,
    asteroids: Vec<Rock>,
    round_winners: Vec<Winner>,
}

impl Round {
    pub(super) fn view(&self, at: Millis) -> View {
        let revealed = matches!(self.phase, Phase::Reveal | Phase::Finished);
        let picking = matches!(
            self.phase,
            Phase::Running | Phase::SafetyDelay | Phase::Reveal
        ) || (self.phase == Phase::Finished && self.round > 0);
        let asteroids = (0..ASTEROIDS)
            .map(|i| {
                let miners_count = if picking {
                    self.miners
                        .iter()
                        .filter(|m| m.pick.is_some_and(|(s, _)| usize::from(s) == i))
                        .count()
                } else {
                    0
                };
                let instability_pct =
                    u8::try_from((miners_count * 100 / self.miners.len().max(1)).min(100))
                        .expect("at most 100");
                let content = if revealed && self.round > 0 {
                    match self.board[i] {
                        super::Rock::Nugget => "gold",
                        super::Rock::Quantanium => "quantanium",
                        super::Rock::Empty => "empty",
                    }
                } else {
                    "hidden"
                };
                Rock {
                    slot: u8::try_from(i + 1).expect("six asteroids"),
                    label: format!("AST-0{}", i + 1),
                    miners_count,
                    instability_pct,
                    content,
                }
            })
            .collect();
        let consolation = self.end == Some(End::Consolation);
        let reward = if consolation {
            self.config.consolation
        } else {
            self.config.prize
        };
        let round_winners = if self.phase == Phase::Finished {
            self.miners
                .iter()
                .filter(|m| m.paid > 0)
                .take(6)
                .map(|m| Winner {
                    display_name: m.name.clone(),
                    reward_qc: if reward.kind == RewardKind::Qc {
                        m.paid
                    } else {
                        0
                    },
                    reward_amount: m.paid,
                    reward_kind: reward.kind,
                    is_consolation: consolation,
                })
                .collect()
        } else {
            Vec::new()
        };
        let standing = self.standing().count();
        View {
            id: self.id.clone(),
            phase: self.phase,
            end: self.end,
            config: self.config.clone(),
            round: self.round.max(1),
            total_rounds: ROUNDS,
            participant_count: self.miners.len(),
            remaining_ms: if self.phase.active() {
                (self.deadline - at).max(0)
            } else {
                0
            },
            pot_qc: self
                .miners
                .iter()
                .filter(|m| m.fee_event.is_some() && !m.refunded)
                .count() as i64
                * self.config.entry_fee_qc,
            prize_kind: self.config.prize.kind,
            prize_amount: self.config.prize.amount,
            penalty_qc: self.config.penalty_qc,
            survivor_count: revealed.then_some(standing),
            eliminated_count: revealed.then_some(self.miners.len() - standing),
            asteroids,
            round_winners,
        }
    }
}
