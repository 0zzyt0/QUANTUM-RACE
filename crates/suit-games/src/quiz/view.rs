//! Public allow-list. The deck, user ids and per-pilot answers never leave Rust.
use super::*;

#[derive(Serialize)]
pub struct Choice {
    key: char,
    label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    votes: Option<usize>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Leader {
    rank: usize,
    display_name: String,
    score: u32,
    shield_tier: Option<u8>,
    paid: i64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub id: String,
    pub phase: Phase,
    pub end: Option<End>,
    config: Config,
    round: usize,
    total_rounds: usize,
    participant_count: usize,
    remaining_ms: Millis,
    question: String,
    category: String,
    options: Vec<Choice>,
    #[serde(skip_serializing_if = "Option::is_none")]
    correct_option_key: Option<char>,
    #[serde(skip_serializing_if = "Option::is_none")]
    explanation: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    survivor_count: Option<usize>,
    leaderboard: Vec<Leader>,
    // The highest eligible survivor may rank outside the five display rows.
    #[serde(skip_serializing_if = "Option::is_none")]
    winner: Option<Leader>,
    #[serde(skip_serializing_if = "Option::is_none")]
    shields: Option<serde_json::Value>,
}

impl Round {
    pub(super) fn view(&self, at: Millis) -> View {
        let reveal = matches!(self.phase, Phase::Reveal | Phase::Finished);
        let visible = !matches!(self.phase, Phase::Lobby | Phase::Cancelled);
        let q = &self.deck[self.index];
        let options = if visible {
            q.options
                .iter()
                .zip(bank::KEYS)
                .map(|(choice, key)| Choice {
                    key,
                    label: choice.text.clone(),
                    votes: reveal.then(|| {
                        self.pilots
                            .iter()
                            .filter(|p| p.answer.is_some_and(|(k, _)| k == key))
                            .count()
                    }),
                })
                .collect()
        } else {
            vec![]
        };
        let order = self.order();
        let leader = |(rank, &i): (usize, &usize)| {
            let p = &self.pilots[i];
            Leader {
                rank: rank + 1,
                display_name: p.name.clone(),
                score: p.score,
                shield_tier: (p.shields > 0).then_some(p.tier),
                paid: p.paid,
            }
        };
        let leaderboard = if self.phase == Phase::Cancelled {
            vec![]
        } else {
            order.iter().take(5).enumerate().map(leader).collect()
        };
        let winner = if self.phase == Phase::Finished && self.config.single_prize() {
            order
                .iter()
                .enumerate()
                .find(|&(_, &i)| self.pilots[i].paid > 0)
                .map(leader)
        } else {
            None
        };
        let count = |tier| {
            self.pilots
                .iter()
                .filter(|p| p.tier == tier && p.shields > 0)
                .count()
        };
        View {
            id: self.id.clone(),
            phase: self.phase,
            end: self.end,
            config: self.config.clone(),
            round: self.index + 1,
            total_rounds: self.deck.len(),
            participant_count: self.pilots.len(),
            remaining_ms: if self.phase.active() {
                (self.deadline - at).max(0)
            } else {
                0
            },
            question: if visible {
                q.question.clone()
            } else {
                String::new()
            },
            category: if visible {
                q.category.clone()
            } else {
                String::new()
            },
            options,
            correct_option_key: reveal.then(|| q.key()),
            explanation: reveal.then(|| q.explanation.clone()),
            survivor_count: reveal.then(|| {
                self.pilots
                    .iter()
                    .filter(|p| p.eliminated.is_none())
                    .count()
            }),
            leaderboard,
            winner,
            shields: self
                .config
                .shields
                .then(|| json!({"tier1":count(1),"tier2":count(2),"tier3":count(3)})),
        }
    }
}

pub async fn info(c: &mut SqliteConnection, at: Millis) -> Result<Option<View>> {
    check_time(at)?;
    Ok(read(c).await?.map(|r| r.view(at)))
}
