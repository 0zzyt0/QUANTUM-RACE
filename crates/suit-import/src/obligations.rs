use crate::{Blocker, Pending, Result};
use serde::Deserialize;
use sqlx::SqliteConnection;
use suit_core::DataEnvironment;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Round {
    id: String,
    state: String,
    #[serde(default)]
    settlement_error: bool,
}

pub(crate) async fn pending(
    db: &mut SqliteConnection,
    expected: DataEnvironment,
) -> Result<Pending> {
    let mut pending = Pending::default();
    let rounds: Vec<(String, String)> = sqlx::query_as(
        "SELECT key,value_json FROM application_settings
         WHERE key='coin_round_v1' OR key GLOB 'race.recreation.*'",
    )
    .fetch_all(&mut *db)
    .await?;
    for (key, json) in rounds {
        let round: Round = serde_json::from_str(&json).map_err(|_| Blocker::InconsistentState)?;
        if round.id.trim().is_empty() {
            return Err(Blocker::InconsistentState);
        }
        if key == "coin_round_v1" {
            match round.state.as_str() {
                "open" => pending.coin += 1,
                "settled" | "cancelled" => (),
                _ => return Err(Blocker::InconsistentState),
            }
        } else {
            if expected != DataEnvironment::Demo {
                return Err(Blocker::WrongEnvironment);
            }
            if key.strip_prefix("race.recreation.") != Some(&round.id) {
                return Err(Blocker::InconsistentState);
            }
            match round.state.as_str() {
                "ready" | "running" => pending.races += 1,
                "settled" | "cancelled" => pending.races += i64::from(round.settlement_error),
                _ => return Err(Blocker::InconsistentState),
            }
        }
    }

    pending.quiz = sqlx::query_scalar(
        "SELECT COUNT(*) FROM quiz_live_sessions WHERE status NOT IN ('rewarded','abandoned')",
    )
    .fetch_one(&mut *db)
    .await?;

    // A race attached to a draw also blocks the season. A forfeited chain
    // can still leave PRIZE_PENDING in v1 until the operator resolves it.
    let (active, racing, prizes, invalid): (i64,i64,i64,i64) = sqlx::query_as(
        "SELECT
          COUNT(*) FILTER (WHERE s.state NOT IN ('COMPLETED','CANCELLED')),
          COUNT(*) FILTER (WHERE s.state='RACING'),
          COUNT(*) FILTER (WHERE p.status NOT IN ('delivered','forfeited')),
          COUNT(*) FILTER (WHERE
            s.state NOT IN ('DRAFT','OPEN','ENTRIES_LOCKED','DRAW_COMMITTED','DRAW_FINALIZED',
                            'RACING','WINNER_REVEALED','PRIZE_PENDING','COMPLETED','CANCELLED')
            OR (d.id IS NOT NULL AND (s.state='CANCELLED' OR c.draw_id IS NOT d.draw_id
                                       OR snap.draw_id IS NOT d.draw_id))
            OR (s.state IN ('DRAW_FINALIZED','RACING','WINNER_REVEALED','PRIZE_PENDING','COMPLETED')
                AND d.id IS NULL)
            OR (p.id IS NOT NULL AND (p.draw_id IS NOT d.draw_id OR p.winner_user_id IS NOT d.winner_user_id
                OR p.status NOT IN ('pending','contacted','claimed','delivered','forfeited')
                OR s.state NOT IN ('PRIZE_PENDING','COMPLETED')))
            OR (s.state='COMPLETED' AND (p.status IS NOT 'delivered' OR p.closed_at IS NULL))
            OR (s.state='PRIZE_PENDING' AND p.id IS NULL))
         FROM giveaway_seasons s
         LEFT JOIN giveaway_commitments c ON c.season_id=s.id
         LEFT JOIN giveaway_snapshots snap ON snap.season_id=s.id
         LEFT JOIN giveaway_draws d ON d.season_id=s.id
         LEFT JOIN prize_claims p ON p.season_id=s.id"
    ).fetch_one(&mut *db).await?;
    if invalid != 0 {
        return Err(Blocker::InconsistentState);
    }
    pending.races += racing;
    pending.giveaways = active;
    pending.prizes = prizes;
    Ok(pending)
}
