//! Entry fees of the paid minigames (SQP-047a): one QC charge per player and
//! game, refunded at most once.
//!
//! Every fee and every refund has its own ledger event id, derived from the
//! game, the game's id and the player:
//!
//! * charge: `<game>:<id>:fee:<user>`, source [`FEE_SOURCE`];
//! * refund: `<game>:<id>:refund:<user>`, source
//!   [`suit_economy::MINIGAME_REFUND`], linked to the charge.
//!
//! A replayed charge is the same ledger row, so it cannot charge twice. A
//! second refund of the same charge is the same row too, and a refund under
//! any other id is refused by the ledger. The Race uses these ids since
//! SQP-032; Mining and DataHack use them as well. (The Quiz keeps its own
//! refund id from SQP-034.)
//!
//! Call these inside the transaction that records the entry or the
//! cancellation, so the money and the game never disagree.
//!
//! After a refund, charging the same player in the same game again finds
//! the old charge and returns it without charging: check "already joined"
//! before charging, and give every game its own id.

use sqlx::SqliteConnection;
use suit_core::{Error, ErrorCode, Millis, Result};
use suit_economy::{Applied, MINIGAME_REFUND, Op, UserId, debit_qc, refund_qc};

/// Ledger source of entry fees.
pub const FEE_SOURCE: &str = "minigame_fee";

/// The ledger event id of `user`'s fee in game `game_id` of kind `game`
/// (`"race"`, `"mining"`, `"datahack"`).
pub fn fee_event(game: &str, game_id: &str, user: UserId) -> String {
    format!("{game}:{game_id}:fee:{user}")
}

/// The ledger event id of the refund of [`fee_event`].
pub fn refund_event(game: &str, game_id: &str, user: UserId) -> String {
    format!("{game}:{game_id}:refund:{user}")
}

/// What charging an entry fee did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Charge {
    /// The game is free: nothing was charged.
    Free,
    /// The fee is charged (now, or by an earlier replay of the same entry).
    /// Keep the event id: the refund needs it.
    Charged(String),
    /// The player has less QC than the fee. Nothing was charged.
    NotEnoughQc,
}

/// Charges `fee_qc` (0 is free) from `user` for game `game_id`, at `at`
/// (the time the join message was sent).
pub async fn charge_fee(
    conn: &mut SqliteConnection,
    game: &str,
    game_id: &str,
    user: UserId,
    fee_qc: i64,
    at: Millis,
) -> Result<Charge> {
    if fee_qc == 0 {
        return Ok(Charge::Free);
    }
    let event_id = fee_event(game, game_id, user);
    let op = Op {
        event_id: &event_id,
        actor: "system",
        source: FEE_SOURCE,
        reason: None,
        at,
    };
    match debit_qc(conn, user, fee_qc, op).await {
        Ok(Applied::Applied | Applied::Duplicate) => Ok(Charge::Charged(event_id)),
        Err(e)
            if matches!(
                e.code,
                ErrorCode::InsufficientQp | ErrorCode::NegativeBalance
            ) =>
        {
            Ok(Charge::NotEnoughQc)
        }
        Err(e) => Err(e),
    }
}

/// Refunds the fee `charge` (as [`Charge::Charged`] returned it) to `user`.
/// Refunding it again is a no-op. A `charge` that is not this game's fee
/// of this player is refused with `INVALID_ARGUMENT`, and nothing moves.
pub async fn refund_fee(
    conn: &mut SqliteConnection,
    game: &str,
    game_id: &str,
    user: UserId,
    charge: &str,
    at: Millis,
) -> Result<()> {
    if charge != fee_event(game, game_id, user) {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "not this game's fee of this player",
        ));
    }
    let event_id = refund_event(game, game_id, user);
    let op = Op {
        event_id: &event_id,
        actor: "system",
        source: MINIGAME_REFUND,
        reason: None,
        at,
    };
    refund_qc(conn, user, charge, op).await?;
    Ok(())
}
