/** Viewer categories used by the LOYALTY economy only. */
export const VIEWER_CATEGORIES = ['regular', 'follower', 'tier1', 'tier2', 'tier3'] as const;
export type ViewerCategory = (typeof VIEWER_CATEGORIES)[number];

export const SUB_TIERS = ['tier1', 'tier2', 'tier3'] as const;
export type SubTier = (typeof SUB_TIERS)[number];

/**
 * Two strictly separated Quantum Point balances (spec §10):
 * - `giveaway`: earned only through FREE participation; the main source of tickets.
 * - `loyalty`: includes subscription / gift bonuses; cosmetic by default, and only
 *   convertible into bonus tickets when the owner explicitly enables it.
 */
export const QP_KINDS = ['giveaway', 'loyalty'] as const;
export type QpKind = (typeof QP_KINDS)[number];

export const QP_SOURCES = [
  'presence',
  'subscription',
  'gift_subscription',
  'community_event',
  'ticket_redemption',
  'admin_adjustment',
  'demo',
] as const;
export type QpSource = (typeof QP_SOURCES)[number];

export const TICKET_SOURCES = [
  'redeem_giveaway_qp',
  'redeem_loyalty_qp',
  'quiz',
  'community_event',
  'admin_adjustment',
  /** Surplus above the previous season's draw cap (owner decision 2026-12-07, QR-041). */
  'carry_over',
  'wallet_participation',
] as const;
export type TicketSource = (typeof TICKET_SOURCES)[number];

/** Giveaway lifecycle (spec §14). Phase 1 implements DRAFT → OPEN → ENTRIES_LOCKED. */
export const SEASON_STATES = [
  'DRAFT',
  'OPEN',
  'ENTRIES_LOCKED',
  'DRAW_COMMITTED',
  'DRAW_FINALIZED',
  'RACING',
  'WINNER_REVEALED',
  'PRIZE_PENDING',
  'COMPLETED',
  'CANCELLED',
] as const;
export type SeasonState = (typeof SEASON_STATES)[number];

export type DataEnvironment = 'production' | 'demo';
