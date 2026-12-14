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
};
