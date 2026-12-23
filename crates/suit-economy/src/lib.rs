//! Economy of SUIT - QUANTUM PLAY! (ADR-0023 §4, SQP-003).
//!
//! * **QC** (Quantum Credits) is the unified v1 QP: `quantum_balances`
//!   giveaway + loyalty buckets, backed by the append-only `quantum_transactions`.
//! * **Tickets** live in the permanent wallet, `ticket_wallet_transactions`.
//! * Every viewer-facing operation passes the [`eligibility`] gate inside the
//!   caller's transaction: blacklist, then quarantine, then follower status.
//!
//! Files written here stay readable by QUANTUM PLAY v1: same tables, same
//! idempotency keys, same hash-chained audit log.

pub mod admin;
pub mod audit;
mod db;
pub mod directory;
pub mod earning;
pub mod eligibility;
pub mod events;
pub mod presence;
pub mod settings;
pub mod viewers;
pub mod wallet;

pub use admin::{
    BalanceKind, BulkBankAction, BulkBankRequest, BulkBankSummary, ResetRequest, ResetSummary,
    SetBalancesRequest, adjust_balance, bulk_bank_action, reset_balances, set_viewer_balances,
};
pub use directory::{
    BlockedViewer, ViewerPage, ViewerRow, blocked_viewers, list_viewers, set_viewer_blocked,
};
pub use earning::{EarningSettings, earning_settings, earning_settings_at, save_earning_settings};
pub use eligibility::{
    Purpose, Verdict, ViewerSummary, eligibility, find_viewer, is_blacklisted, is_quarantined,
    normalize_login, set_quarantine,
};
pub use events::{
    CHEER_SOURCE, CheerEvent, EventRewardOutcome, GIFT_SUB_SOURCE, GiftSubEvent,
    SUBSCRIPTION_SOURCE, SubTier, SubscriptionEvent, award_cheer, award_gift_sub,
    award_subscription, gift_sub_qc,
};
pub use presence::{
    PresenceInterval, PresenceOutcome, PresenceViewer, award_presence_interval, is_subscriber,
    presence_multiplier_bp, sub_tier,
};
pub use settings::{
    EarningControls, EarningKind, Rules, active_rules, earning_controls, ensure_rules,
    set_earning_control, wallet_enabled,
};
pub use viewers::{ViewerInput, upsert_viewer};
pub use wallet::{
    ADMIN_ADJUSTMENT, Conversion, GIVEAWAY_ENTRY, GIVEAWAY_REFUND, MAX_TICKETS_PER_REQUEST,
    MINIGAME_REFUND, Op, Wallet, balances, convert_qc_to_tickets, credit_qc, credit_tickets,
    debit_qc, debit_tickets, refund_giveaway_tickets, refund_qc, refund_tickets, ticket_balance,
};

/// Internal viewer id (`users.id`).
pub type UserId = i64;

/// Outcome of an idempotent write: a replay with the same event id is a no-op;
/// a conflicting replay is an error.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Applied {
    Applied,
    Duplicate,
}
