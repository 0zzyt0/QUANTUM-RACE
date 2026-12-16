/** `coin_*` commands. Owner: Claude (SQP-028, ADR-0023 §9). */
import { invoke } from './core';

export type CoinRewardKind = 'qc' | 'tickets';
export type CoinSide = 'heads' | 'tails';
export type CoinRoundState = 'open' | 'settled' | 'cancelled';
/**
 * Why a round ended without the normal settlement:
 * - `owner`: the streamer cancelled it;
 * - `paused`: that earning was paused at close or at settlement;
 * - `payoutFailed`: the payout failed and was rolled back;
 * - `offline`: the stream dropped (or reconnected) before it settled.
 */
export type CoinEndReason = 'owner' | 'paused' | 'payoutFailed' | 'offline';

/**
 * One Cara o Cruz round. Counts only, never who voted. The same shape is the
 * payload of the overlay `coin` view (`CoinView | null`).
 *
 * - Followers outside quarantine vote `!cara` / `!cruz` while live; the first
 *   vote counts.
 * - `settled` with `winner: null` is a tie or a round without votes (nobody
 *   paid). Otherwise each voter on `winner` got the full `amount`;
 *   `awarded` counts them.
 */
export interface CoinView {
  id: string;
  state: CoinRoundState;
  kind: CoinRewardKind;
  /** 1–1000, in QC or Tickets per winner. */
  amount: number;
  opensAt: number;
  /** Voting ends here; the host settles at this time. */
  closesAt: number;
  heads: number;
  tails: number;
  winner: CoinSide | null;
  awarded: number;
  endedAt: number | null;
  endReason: CoinEndReason | null;
}

export interface CoinState {
  /** The open round, or the last one that ended (`null` before the first). */
  round: CoinView | null;
  /** A round may be opened only while the stream is live. */
  live: boolean;
  /** Host clock, for the countdown. */
  serverNow: number;
}

export interface CoinOpenRequest {
  kind: CoinRewardKind;
  /** 1–1000. */
  amount: number;
  /** Voting time, 10–180 s. */
  seconds: number;
}

/** Poll `getState` about once a second while the page is visible. */
export const coinIpc = {
  getState: () => invoke<CoinState>('coin_get_state'),
  /**
   * Errors: `INVALID_ARGUMENT`, `GAME_ACTIVE`, `EARNING_PAUSED`,
   * `INVALID_STATE_TRANSITION` (Tickets without the activated wallet, or
   * `details.reason === 'offline'` while the stream is not live).
   */
  open: (request: CoinOpenRequest) => invoke<CoinView>('coin_open', { ...request }),
  /** Cancels round `id` only (never a newer one). Errors: `INVALID_ARGUMENT`. */
  cancel: (id: string) => invoke<CoinView>('coin_cancel', { id }),
};
