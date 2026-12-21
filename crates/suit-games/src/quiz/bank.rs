//! Local v2 bank. Never serialize this type into a status or an OBS snapshot.
use super::invalid;
use crate::race::sim::{OsRng, RaceRng};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashSet};
use suit_core::{Error, Result};

pub(super) const KEYS: [char; 4] = ['A', 'B', 'C', 'D'];
const LEVELS: [&str; 4] = ["FACIL", "MEDIA", "DIFICIL", "MUY_DIFICIL"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bank {
    title: String,
    language: String,
    version: String,
    question_count: usize,
    levels: Vec<Level>,
    questions: Vec<Question>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Level {
    id: String,
    points: u32,
    question_count: usize,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Choice {
    id: char,
    pub text: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Question {
    pub id: String,
    difficulty: String,
    pub category: String,
    pub question: String,
    pub options: [Choice; 4],
    correct_option_id: char,
    correct_answer: String,
    #[serde(default)]
    pub explanation: String,
    pub points: u32,
}

impl Question {
    pub fn key(&self) -> char {
        KEYS[self
            .options
            .iter()
            .position(|o| o.id == self.correct_option_id)
            .expect("validated option")]
    }
    pub(super) fn valid(&self) -> bool {
        let mut labels = HashSet::new();
        !self.id.is_empty()
            && self.id.len() <= 32
            && self
                .id
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
            && (5..=300).contains(&self.question.trim().chars().count())
            && (1..=40).contains(&self.category.trim().chars().count())
            && self.explanation.chars().count() <= 500
            && KEYS
                .iter()
                .all(|id| self.options.iter().any(|o| o.id == *id))
            && self.options.iter().all(|o| {
                (1..=120).contains(&o.text.trim().chars().count())
                    && labels.insert(o.text.trim().to_lowercase())
            })
            && self.options.iter().any(|o| {
                o.id == self.correct_option_id
                    && o.text.trim().to_lowercase() == self.correct_answer.trim().to_lowercase()
            })
    }
}

fn shuffle<T>(values: &mut [T]) -> Result<()> {
    for i in (1..values.len()).rev() {
        let j = OsRng
            .below((i + 1) as u32)
            .map_err(|e| Error::internal(e.to_string()))?;
        values.swap(i, j as usize);
    }
    Ok(())
}

/// Draw only from unseen questions until the next bank cycle. Record usage
/// when actually shown, not on opening a lobby that might be cancelled.
pub(super) fn draw(raw: &str, used: &mut BTreeSet<String>, limit: usize) -> Result<Vec<Question>> {
    let bad = || invalid("invalid Quiz v2 bank");
    if raw.len() > 4_194_304 {
        return Err(bad());
    }
    let bank: Bank = serde_json::from_str(raw).map_err(|_| bad())?;
    if bank.title.trim().is_empty()
        || bank.language.len() < 2
        || !matches!(bank.version.as_str(), "2" | "2.0")
        || !(1..=5000).contains(&bank.question_count)
        || bank.question_count != bank.questions.len()
        || !(1..=4).contains(&bank.levels.len())
    {
        return Err(bad());
    }
    let mut levels = HashSet::new();
    for level in &bank.levels {
        if !levels.insert(&level.id)
            || !LEVELS.contains(&level.id.as_str())
            || !(1..=100_000).contains(&level.points)
            || bank
                .questions
                .iter()
                .filter(|q| q.difficulty == level.id)
                .count()
                != level.question_count
        {
            return Err(bad());
        }
    }
    let mut ids = HashSet::new();
    let mut texts = HashSet::new();
    for q in &bank.questions {
        if !q.valid()
            || !ids.insert(q.id.clone())
            || !texts.insert(q.question.trim().to_lowercase())
            || !bank
                .levels
                .iter()
                .any(|l| l.id == q.difficulty && l.points == q.points)
        {
            return Err(bad());
        }
    }
    used.retain(|id| ids.contains(id));
    if used.len() == ids.len() {
        used.clear();
    }
    let mut pools: [Vec<Question>; 4] = std::array::from_fn(|_| vec![]);
    for q in bank.questions.into_iter().filter(|q| !used.contains(&q.id)) {
        pools[LEVELS
            .iter()
            .position(|l| *l == q.difficulty)
            .ok_or_else(bad)?]
        .push(q);
    }
    for pool in &mut pools {
        shuffle(pool)?;
    }
    let mut deck: Vec<Question> = Vec::new();
    for n in 0..limit {
        let target = (n / 3).min(3);
        let Some(mut q) = (target..4)
            .chain((0..target).rev())
            .find_map(|i| pools[i].pop())
        else {
            break;
        };
        loop {
            shuffle(&mut q.options)?;
            // Match v1 even when three questions fit in Twitch’s duplicate window.
            if deck
                .iter()
                .rev()
                .take(2)
                .all(|prior| prior.key() != q.key())
            {
                break;
            }
        }
        deck.push(q);
    }
    Ok(deck)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn correct_letters_avoid_both_previous_rounds() {
        let mut bank: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/suit-quiz-bank.json"
        ))
        .unwrap();
        let questions: Vec<_> = (0..25)
            .map(|i| {
                let mut item = bank["questions"][0].clone();
                item["id"] = format!("TEST-{i}").into();
                item["question"] = format!("Synthetic question {i}?").into();
                item
            })
            .collect();
        bank["questions"] = questions.into();
        bank["questionCount"] = 25.into();
        bank["levels"][0]["questionCount"] = 25.into();
        let deck = draw(&bank.to_string(), &mut BTreeSet::new(), 25).unwrap();
        assert_eq!(deck.len(), 25);
        for triple in deck.windows(3) {
            assert_ne!(triple[0].key(), triple[1].key());
            assert_ne!(triple[1].key(), triple[2].key());
            assert_ne!(triple[0].key(), triple[2].key());
        }
    }
}
