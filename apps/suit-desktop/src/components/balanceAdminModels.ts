/**
 * Client-side checks for balance administration (SQP-062). Rust
 * (`suit-economy::admin`) stays authoritative for every rule.
 */
import { isIpcError, type BalanceKind } from '../ipc';

export type AdjustDirection = 'add' | 'remove';

/** Largest exact integer, as Rust's `MAX_EXACT`. */
export const MAX_ADJUST_AMOUNT = Number.MAX_SAFE_INTEGER;

/** Phrase the streamer types to reset every viewer's balances. */
export const RESET_ALL_PHRASE = 'RESET';

export type AmountCheck =
  { ok: true; amount: number } | { ok: false; errorKey: 'balances.errors.amount' };

/** Parses a positive whole amount and signs it for the IPC call. */
export function signedAdjustAmount(raw: string, direction: AdjustDirection): AmountCheck {
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) return { ok: false, errorKey: 'balances.errors.amount' };
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n <= 0 || n > MAX_ADJUST_AMOUNT) {
    return { ok: false, errorKey: 'balances.errors.amount' };
  }
  return { ok: true, amount: direction === 'add' ? n : -n };
}

/** Tickets are the permanent wallet: v1 only resets it in a demo profile. */
export function canResetTickets(environment: 'demo' | 'production' | null): boolean {
  return environment === 'demo';
}

export function isResetSelectionValid(qc: boolean, tickets: boolean): boolean {
  return qc || tickets;
}

const ERROR_KEYS: Record<string, string> = {
  AUDIT_REASON_REQUIRED: 'viewers.errors.reasonTooShort',
  INSUFFICIENT_QP: 'balances.errors.insufficient',
  NEGATIVE_BALANCE: 'balances.errors.insufficient',
  NOT_FOUND: 'viewers.errors.notFound',
  CONFLICT: 'balances.errors.conflict',
  INVALID_STATE_TRANSITION: 'balances.errors.notAllowed',
  INVALID_ARGUMENT: 'balances.errors.invalid',
  OUT_OF_RANGE: 'balances.errors.amount',
};

/** Maps `economy_adjust_balance` / `economy_reset_balances` errors to i18n keys. */
export function balanceErrorKey(err: unknown): { key: string; code?: string } {
  if (isIpcError(err))
    return { key: ERROR_KEYS[err.code] ?? 'balances.errors.generic', code: err.code };
  return { key: 'balances.errors.generic' };
}

export const BALANCE_KINDS: readonly BalanceKind[] = ['qc', 'tickets'];
