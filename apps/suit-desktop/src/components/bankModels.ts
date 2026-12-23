import type { BankViewerRow } from '../ipc';

/** Visual color role in the Bank table (`SQP-070`):
 * - `subscriber` -> Purple (Morado)
 * - `follower`   -> Green  (Verde)
 * - `guest`      -> Gray   (Gris)
 */
export type BankColorTier = 'subscriber' | 'follower' | 'guest';

export type BankFilterKind = 'all' | 'live' | 'subscriber' | 'follower' | 'guest';

export const BANK_MAX_AMOUNT = 10_000_000;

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
