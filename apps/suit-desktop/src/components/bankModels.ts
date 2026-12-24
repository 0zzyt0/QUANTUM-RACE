import { isIpcError, type BalanceKind, type BankBulkInput, type BankViewerRow } from '../ipc';

/** Visual color role in the Bank table (`SQP-070`):
 * - `subscriber` -> Purple (Morado)
 * - `follower`   -> Green  (Verde)
 * - `guest`      -> Gray   (Gris)
 */
export type BankColorTier = 'subscriber' | 'follower' | 'guest';

export type BankFilterKind = 'all' | 'live' | 'subscriber' | 'follower' | 'guest';

export type BankBulkModalKind = 'zeroAll' | 'creditAll' | 'seizeAll';

export const BANK_MAX_AMOUNT = 10_000_000;

const MAX_ERROR_DETAIL_CHARS = 180;

export function classifyBankViewer(
  viewer: Pick<BankViewerRow, 'isSubscriber' | 'isFollower'>,
): BankColorTier {
  if (viewer.isSubscriber) return 'subscriber';
  if (viewer.isFollower) return 'follower';
  return 'guest';
}

export function filterBankViewers(
  rows: readonly BankViewerRow[],
  filter: BankFilterKind,
): BankViewerRow[] {
  switch (filter) {
    case 'all':
      return [...rows];
    case 'live':
      return rows.filter((r) => r.isLive);
    case 'subscriber':
      return rows.filter((r) => classifyBankViewer(r) === 'subscriber');
    case 'follower':
      return rows.filter((r) => classifyBankViewer(r) === 'follower');
    case 'guest':
      return rows.filter((r) => classifyBankViewer(r) === 'guest');
  }
}

export function parseBankInt(raw: string, min: number, max = BANK_MAX_AMOUNT): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < min || n > max) return null;
  return n;
}

/**
 * Builds the unified camelCase `BankBulkInput` payload sent to
 * `economy_bank_bulk_action` (`SQP-075`). All three variants carry explicit
 * `onlyLive` so Rust and UI share a single schema.
 */
export function buildBankBulkInput(
  modal: BankBulkModalKind,
  opts: {
    kind: BalanceKind;
    amount: number;
    onlyLive: boolean;
    zeroAllQc: boolean;
    zeroAllTickets: boolean;
  },
): BankBulkInput {
  if (modal === 'zeroAll') {
    return {
      type: 'zeroAll',
      qc: opts.zeroAllQc,
      tickets: opts.zeroAllTickets,
      onlyLive: false,
    };
  }
  return {
    type: modal === 'creditAll' ? 'credit' : 'seize',
    kind: opts.kind,
    amount: opts.amount,
    onlyLive: opts.onlyLive,
  };
}

function sanitizeErrorDetail(raw: string): string | null {
  let clean = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    clean += code < 0x20 || code === 0x7f ? ' ' : raw[i];
  }
  const compact = clean.replace(/\s+/g, ' ').trim();
  if (!compact) return null;
  if (compact.length <= MAX_ERROR_DETAIL_CHARS) return compact;
  return `${compact.slice(0, MAX_ERROR_DETAIL_CHARS - 1).trimEnd()}…`;
}

/**
 * Extracts a concise, concrete error detail from either a domain `IpcError`,
 * a raw Tauri argument-deserialization string, or a standard `Error`.
 */
export function extractBankErrorDetail(err: unknown): string | null {
  if (isIpcError(err)) {
    const msg = sanitizeErrorDetail(err.message);
    if (msg) return `${err.code}: ${msg}`;
    return sanitizeErrorDetail(err.code);
  }
  if (err instanceof Error) {
    return sanitizeErrorDetail(err.message);
  }
  if (typeof err === 'string') {
    return sanitizeErrorDetail(err);
  }
  return null;
}

export type BankTranslateFn = (key: string, params?: Record<string, string | number>) => string;

/**
 * Maps a Bank IPC failure to an actionable UI error string (`SQP-075`):
 * known user-input errors return localized guidance; any other IPC/Tauri error
 * surfaces the concrete sanitized detail instead of hiding behind a generic text.
 */
export function formatBankActionError(err: unknown, t: BankTranslateFn): string {
  if (isIpcError(err)) {
    if (err.code === 'AUDIT_REASON_REQUIRED') return t('bank.errors.reasonRequired');
    if (err.code === 'OUT_OF_RANGE') return t('bank.errors.invalidAmount');
    if (err.code === 'CONFLICT') return t('bank.errors.identityChanged');
  }
  const detail = extractBankErrorDetail(err);
  if (detail) {
    return t('bank.errors.actionFailedWithDetail', { detail });
  }
  return t('bank.errors.actionFailed');
}
