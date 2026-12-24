/** `economy_*` commands. Owner: Claude (SQP-003, ADR-0023 §4). */
import { invoke } from './core';

/** QC = unified QP (giveaway + loyalty buckets); Tickets = permanent wallet. */
export interface GlobalBalances {
  qc: number;
  tickets: number;
  wallets: number;
}

/** One viewer's balances. `qc = giveawayQc + loyaltyQc`. */
export interface Wallet {
  qc: number;
  giveawayQc: number;
  loyaltyQc: number;
  /** Every QC ever credited, spent or not. */
  lifetimeQc: number;
  tickets: number;
}

/**
 * A viewer as the streamer sees it.
 *
 * - `quarantined`: the viewer cannot earn or spend QC or Tickets and cannot join
 *   minigames or any giveaway, public ones included. `!cartera` still works.
 * - `blacklisted`: silently ignored everywhere.
 * - Non-followers have no wallet and may only join public giveaways.
 */
export interface ViewerSummary {
  userId: number;
  login: string;
  displayName: string;
  isFollower: boolean;
  quarantined: boolean;
  blacklisted: boolean;
  wallet: Wallet;
}

/**
 * The QC amounts the streamer sets in Settings (SQP-008). Integers.
 * Viewers only earn QC while the stream is online; redemptions too.
 *
 * | Field | Range |
 * |---|---|
 * | `qcPerMinute` (before sub ×2/×3/×4 and hype train ×2) | 0–100 000 |
 * | `intervalMinutes` (minutes between presence credits) | 1–60 |
 * | `qcPerBit` | 0–1 000 |
 * | `qcPerGiftSub` (for the gifter; anonymous gifts earn nothing) | 0–1 000 000 |
 * | `qcPerTicket` (price of one Ticket in `!canjear`) | 1–10 000 000 |
 */
export interface EarningSettings {
  qcPerMinute: number;
  intervalMinutes: number;
  qcPerBit: number;
  qcPerGiftSub: number;
  qcPerTicket: number;
}

/** `version` is the reward-rules version the values come from. */
export interface EarningSettingsState {
  version: number;
  settings: EarningSettings;
}

/** Which balance a manual adjustment changes (SQP-062). */
export type BalanceKind = 'qc' | 'tickets';

/** The viewer an admin action targets, checked again in Rust. */
export interface ViewerRef {
  login: string;
  userId: number;
}

/** How many viewers a reset covered and how many balances it set to zero. */
export interface ResetSummary {
  users: number;
  changed: number;
}

/**
 * The two earning switches (SQP-061). OFF keeps every balance and stops new
 * earnings of that kind; Tickets OFF also stops `!canjear`. A production file
 * with no saved switch reads both OFF, as in v1.
 */
export interface EarningControls {
  qc: boolean;
  tickets: boolean;
}

export type EarningSwitch = keyof EarningControls;

/** One row of the viewer list (SQP-064 / SQP-070). `qc` is unified QC. */
export interface ViewerRow {
  userId: number;
  twitchUserId: string;
  login: string;
  displayName: string;
  isFollower: boolean;
  isSubscriber?: boolean;
  subTier?: string | null;
  quarantined: boolean;
  blacklisted: boolean;
  qc: number;
  tickets: number;
}

/** One row of the Bank console with live stream presence (`SQP-070`). */
export interface BankViewerRow extends ViewerRow {
  isSubscriber: boolean;
  subTier: string | null;
  isLive: boolean;
}

export interface BankViewerPage {
  rows: BankViewerRow[];
  total: number;
  liveCount: number;
  streamLive: boolean;
}

export type BankBulkInput =
  | { type: 'credit'; kind: BalanceKind; amount: number; onlyLive: boolean }
  | { type: 'seize'; kind: BalanceKind; amount: number; onlyLive: boolean }
  | { type: 'zeroAll'; qc: boolean; tickets: boolean; onlyLive: boolean };

export interface BulkBankSummary {
  users: number;
  changed: number;
  totalMoved: number;
}

/** One page of viewers; `total` counts every match. */
export interface ViewerPage {
  rows: ViewerRow[];
  total: number;
}

/** A blacklist entry (v1 shape). Without `twitchUserId` it matches by login. */
export interface BlockedViewer {
  login: string;
  twitchUserId: string | null;
  at: number;
}

export const economyIpc = {
  getGlobalBalances: () => invoke<GlobalBalances>('economy_get_global_balances'),
  /** `null` when no viewer with that login is known. */
  getViewer: (login: string) => invoke<ViewerSummary | null>('economy_get_viewer', { login }),
  /**
   * Errors: `AUDIT_REASON_REQUIRED` (reason under 3 characters), `NOT_FOUND`,
   * `INVALID_STATE_TRANSITION` (already in the requested state), `INVALID_ARGUMENT`.
   */
  setQuarantine: (login: string, quarantined: boolean, reason: string) =>
    invoke<ViewerSummary>('economy_set_quarantine', { login, quarantined, reason }),
  getEarningSettings: () => invoke<EarningSettingsState>('economy_get_earning_settings'),
  /**
   * Saves a new audited rules version; the same values change nothing.
   * Errors: `INVALID_ARGUMENT` with `details.field` / `min` / `max`.
   */
  setEarningSettings: (settings: EarningSettings) =>
    invoke<EarningSettingsState>('economy_set_earning_settings', { settings }),
  /**
   * Adds (`amount > 0`) or removes (`amount < 0`) QC or Tickets; audited, allowed
   * while earnings are paused, never below zero. Errors: `AUDIT_REASON_REQUIRED`,
   * `INSUFFICIENT_QP` / `NEGATIVE_BALANCE`, `NOT_FOUND`, `CONFLICT` (the login now
   * names another viewer), `INVALID_ARGUMENT`, `INVALID_STATE_TRANSITION`.
   */
  adjustBalance: (viewer: ViewerRef, kind: BalanceKind, amount: number, reason: string) =>
    invoke<ViewerSummary>('economy_adjust_balance', {
      login: viewer.login,
      userId: viewer.userId,
      kind,
      amount,
      reason,
    }),
  /**
   * Sets the chosen balances to zero for one viewer (`target`) or everyone
   * (`null`) through audited debits. Tickets only in a demo profile
   * (`INVALID_STATE_TRANSITION` otherwise).
   */
  resetBalances: (target: ViewerRef | null, qc: boolean, tickets: boolean, reason: string) =>
    invoke<ResetSummary>('economy_reset_balances', { target, qc, tickets, reason }),
  getEarningControls: () => invoke<EarningControls>('economy_get_earning_controls'),
  /**
   * Audited as `earning.control_changed`; the current value changes nothing.
   * Errors: `INVALID_ARGUMENT` (clock behind the latest change),
   * `INVALID_STATE_TRANSITION` (not the main window), `CONFLICT` (no database).
   */
  setEarningControl: (kind: EarningSwitch, enabled: boolean) =>
    invoke<EarningControls>('economy_set_earning_control', { kind, enabled }),
  /**
   * Viewers whose login or display name contains `search`, or whose Twitch id is
   * `search`; most Tickets first. `limit` 1–200, `search` up to 64 characters.
   */
  listViewers: (search: string, limit: number, offset: number) =>
    invoke<ViewerPage>('economy_list_viewers', { search, limit, offset }),
  listBankViewers: (search: string, limit: number, offset: number) =>
    invoke<BankViewerPage>('economy_list_bank_viewers', { search, limit, offset }),
  setViewerBalances: (
    target: ViewerRef,
    targetQc: number | null,
    targetTickets: number | null,
    reason: string,
  ) =>
    invoke<ViewerSummary>('economy_set_viewer_balances', {
      target,
      targetQc,
      targetTickets,
      reason,
    }),
  bankBulkAction: (input: BankBulkInput, reason: string) =>
    invoke<BulkBankSummary>('economy_bank_bulk_action', { input, reason }),
  getBlacklist: () => invoke<BlockedViewer[]>('economy_get_blacklist'),
  /**
   * Blocks or unblocks a viewer, audited; returns the new list. Pass the Twitch id
   * on screen when known. Errors: `INVALID_ARGUMENT` (login), `CONFLICT` (the
   * login now names another viewer), `OUT_OF_RANGE` (10 000 entries).
   */
  setBlocked: (login: string, twitchUserId: string | null, blocked: boolean) =>
    invoke<BlockedViewer[]>('economy_set_blocked', { login, twitchUserId, blocked }),
};
