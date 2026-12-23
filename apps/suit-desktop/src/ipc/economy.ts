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
  getEarningControls: () => invoke<EarningControls>('economy_get_earning_controls'),
  /**
   * Audited as `earning.control_changed`; the current value changes nothing.
   * Errors: `INVALID_ARGUMENT` (clock behind the latest change),
   * `INVALID_STATE_TRANSITION` (not the main window), `CONFLICT` (no database).
   */
  setEarningControl: (kind: EarningSwitch, enabled: boolean) =>
    invoke<EarningControls>('economy_set_earning_control', { kind, enabled }),
};
