use super::*;
use suit_economy::{
    MINIGAME_REFUND, credit_qc, credit_tickets, refund_qc, refund_tickets,
    settings::earning_enabled_now,
};

impl Round {
    fn ask(&mut self, at: Millis) {
        self.phase = Phase::Running;
        self.started = at;
        self.deadline = at + self.config.question_seconds * 1000;
        self.used.insert(self.deck[self.index].id.clone());
        for p in &mut self.pilots {
            p.answer = None;
        }
    }

    fn reveal(&mut self, at: Millis) {
        let q = &self.deck[self.index];
        let key = q.key();
        let correct = |p: &Pilot| p.answer.is_some_and(|(k, _)| k == key);
        // As in v1, a collective miss costs neither a shield nor a life.
        if self.pilots.iter().any(correct) {
            for p in self.pilots.iter_mut().filter(|p| p.eliminated.is_none()) {
                if let Some((_, time)) = p.answer.filter(|(k, _)| *k == key) {
                    p.score += q.points;
                    p.time += time;
                } else if p.shields > 0 {
                    p.shields -= 1;
                } else {
                    p.eliminated = Some(self.index);
                }
            }
        }
        self.phase = Phase::Reveal;
        self.deadline = at + self.config.reveal_seconds * 1000;
    }

    async fn refund(&mut self, c: &mut SqliteConnection, reason: End, at: Millis) -> Result<()> {
        if self.config.fee > 0 {
            for p in &self.pilots {
                let charge = self.fee_event(p.user);
                match self.config.fee_kind {
                    RewardKind::Tickets => refund_tickets(c, p.user, &charge, at).await?,
                    RewardKind::Qc => {
                        refund_qc(
                            c,
                            p.user,
                            &charge,
                            Op {
                                event_id: &format!("refund:{charge}"),
                                source: MINIGAME_REFUND,
                                actor: "system",
                                reason: None,
                                at,
                            },
                        )
                        .await?
                    }
                };
            }
        }
        self.phase = Phase::Cancelled;
        self.end = Some(reason);
        let actor = if reason == End::Owner {
            "owner"
        } else {
            "system"
        };
        let mut payload = json!({
            "reason": reason, "entries": self.pilots.len(),
            "fee": self.config.fee, "kind": self.config.fee_kind
        });
        if matches!(reason, End::NoCorrectAnswers | End::NoEligibleSurvivor) {
            payload["deferredPrize"] = json!({
                "amount": self.config.prizes[0],
                "kind": self.config.prize_kind
            });
        }
        self.audit(c, "quiz.cancelled", actor, at, payload).await
    }

    async fn finish(&mut self, c: &mut SqliteConnection, at: Millis) -> Result<()> {
        // A collective miss never breaks ties in favour of the first joiner.
        if self.pilots.iter().all(|p| p.score == 0) {
            return self.refund(c, End::NoCorrectAnswers, at).await;
        }
        let kind = self.config.prize_kind.earning();
        if !earning_enabled_at(c, kind, self.deadline).await?
            || !earning_enabled_now(c, kind).await?
            || (self.config.needs_wallet() && !wallet_enabled(c).await?)
        {
            return self.refund(c, End::Paused, at).await;
        }
        // Recheck the full survivor list inside the same writer transaction as
        // the credit. Rank stays factual even if the award passes down.
        let amount = self.config.prizes[0];
        let key = format!("quiz:{}:place:1", self.id);
        for (rank, i) in self.order().into_iter().enumerate() {
            let p = &mut self.pilots[i];
            if p.eliminated.is_some() {
                break;
            }
            if eligibility(c, p.user, Purpose::Minigame).await? != Verdict::Allowed
                || eligibility(c, p.user, Purpose::Earn).await? != Verdict::Allowed
            {
                continue;
            }
            let op = Op {
                event_id: &key,
                source: "community_event",
                actor: "system",
                reason: None,
                at: self.deadline,
            };
            match self.config.prize_kind {
                RewardKind::Qc => credit_qc(c, p.user, amount, op).await?,
                RewardKind::Tickets => credit_tickets(c, p.user, amount, op).await?,
            };
            p.paid = amount;
            self.phase = Phase::Finished;
            let payload = json!({
                "winningRank": rank + 1,
                "prize": amount,
                "kind": self.config.prize_kind,
                "eventId": key
            });
            return self.audit(c, "quiz.finished", "system", at, payload).await;
        }
        self.refund(c, End::NoEligibleSurvivor, at).await
    }
}

/// Cancel only the named game. A stale UI action cannot cancel a later game.
pub async fn cancel(c: &mut SqliteConnection, id: &str, reason: End, at: Millis) -> Result<View> {
    check_time(at)?;
    let mut tx = c.begin().await.map_err(db)?;
    let mut r = read(&mut tx)
        .await?
        .filter(|r| r.id == id && r.phase.active())
        .ok_or_else(|| invalid("no active Quiz with this id"))?;
    r.refund(&mut tx, reason, at).await?;
    r.save(&mut tx, at).await?;
    tx.commit().await.map_err(db)?;
    Ok(r.view(at))
}

/// Never skip a question or its reveal after a delayed tick. The host passes
/// only the id bound to the current uninterrupted live observation.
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
    if bound != Some(&r.id) || !r.config.single_prize() {
        r.refund(&mut tx, End::Offline, at).await?;
    } else if at < r.deadline {
        return Ok(Some(r.view(at)));
    } else {
        match r.phase {
            Phase::Lobby if r.pilots.len() < 3 => r.refund(&mut tx, End::TooFew, at).await?,
            Phase::Lobby => r.ask(at),
            Phase::Running if at < r.deadline + r.config.safety_seconds * 1000 => {
                r.phase = Phase::SafetyDelay;
                r.deadline += r.config.safety_seconds * 1000;
            }
            Phase::Running | Phase::SafetyDelay => r.reveal(at),
            Phase::Reveal
                if r.index + 1 == r.deck.len()
                    || r.pilots.iter().filter(|p| p.eliminated.is_none()).count() <= 1 =>
            {
                r.finish(&mut tx, at).await?
            }
            Phase::Reveal => {
                r.index += 1;
                r.ask(at);
            }
            _ => unreachable!("terminal phases handled above"),
        }
        if matches!(r.phase, Phase::Running | Phase::Reveal) {
            r.audit(
                &mut tx,
                "quiz.phase",
                "system",
                at,
                json!({"phase":r.phase,"round":r.index+1,"questionId":r.deck[r.index].id}),
            )
            .await?;
        }
    }
    r.save(&mut tx, at).await?;
    tx.commit().await.map_err(db)?;
    Ok(Some(r.view(at)))
}

/// Called with the host mutex held. Check the generation after acquiring
/// the writer lock and once more after staging the prize. A changed
/// generation undoes the award before refunding the original fees.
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
