/**
 * SQP-029 — Pure presentation helpers for the live Cara o Cruz desktop console.
 * Aligned strictly with Claude's SQP-028 IPC contract (`apps/suit-desktop/src/ipc/coin.ts`)
 * and ADR-0023 §9 (majority vote, full reward per winner, tie pays nobody,
 * stream drop cancels with `endReason: 'offline'`).
 */
import { isIpcError } from '../ipc/core';
import type { CoinEndReason, CoinView } from '../ipc/coin';
import type { ArcadeStatus } from './arcadeGiveawayModels';

export type CoinErrorKey =
  | 'coin.errors.invalidArgument'
  | 'coin.errors.gameActive'
  | 'coin.errors.earningPaused'
  | 'coin.errors.offline'
  | 'coin.errors.walletNotActivated'
  | 'coin.errors.cancelFailed'
  | 'coin.errors.loadFailed'
  | 'coin.errors.unknown';

function hasOfflineReason(details: unknown): boolean {
  if (typeof details !== 'object' || details === null) return false;
  return (details as { reason?: unknown }).reason === 'offline';
}

/** Maps a structured Rust `IpcError` from `coin_open` / `coin_cancel` / `coin_get_state` to a locale key. */
export function mapCoinIpcError(
  error: unknown,
  context: 'load' | 'open' | 'cancel' = 'open',
): CoinErrorKey {
  if (!isIpcError(error)) {
    if (context === 'load') return 'coin.errors.loadFailed';
    if (context === 'cancel') return 'coin.errors.cancelFailed';
    return 'coin.errors.unknown';
  }
  switch (error.code) {
    case 'INVALID_ARGUMENT':
      return context === 'cancel' ? 'coin.errors.cancelFailed' : 'coin.errors.invalidArgument';
    case 'GAME_ACTIVE':
      return 'coin.errors.gameActive';
    case 'EARNING_PAUSED':
      return 'coin.errors.earningPaused';
    case 'INVALID_STATE_TRANSITION':
      return hasOfflineReason(error.details)
        ? 'coin.errors.offline'
        : 'coin.errors.walletNotActivated';
    default:
      if (context === 'load') return 'coin.errors.loadFailed';
      if (context === 'cancel') return 'coin.errors.cancelFailed';
      return 'coin.errors.unknown';
  }
}

/** Returns the dedicated ES/EN locale key for any `CoinEndReason` (including `'offline'`). */
export function coinEndReasonKey(reason: CoinEndReason | null | undefined): string {
  switch (reason) {
    case 'offline':
      return 'coin.endReason.offline';
    case 'paused':
      return 'coin.endReason.paused';
    case 'payoutFailed':
      return 'coin.endReason.payoutFailed';
    case 'owner':
    default:
      return 'coin.endReason.owner';
  }
}

/** Maps live Rust `CoinView | null` to our shared console status LED / phase label. */
export function deriveCoinViewBadge(round: CoinView | null): ArcadeStatus {
  if (!round) return 'idle';
  switch (round.state) {
    case 'open':
      return 'running';
    case 'settled':
      return 'reveal';
    case 'cancelled':
      return 'cancelled';
  }
}

/** Computes a clock-synced remaining countdown (ms) against Rust's `serverNow`. */
export function computeCoinRemainingMs(
  round: CoinView | null,
  serverNow: number,
  elapsedSinceSyncMs: number,
): number {
  if (!round || round.state !== 'open') return 0;
  if (!Number.isFinite(round.closesAt) || !Number.isFinite(serverNow)) return 0;
  const safeElapsed = Number.isFinite(elapsedSinceSyncMs) ? Math.max(0, elapsedSinceSyncMs) : 0;
  return Math.max(0, round.closesAt - (serverNow + safeElapsed));
}

export function isCoinRoundOpen(round: CoinView | null): round is CoinView {
  return round !== null && round.state === 'open';
}

export function isCoinNoVotes(round: CoinView | null): boolean {
  return (
    round !== null &&
    round.state === 'settled' &&
    round.winner === null &&
    round.heads === 0 &&
    round.tails === 0
  );
}
