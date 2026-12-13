/**
 * QR-054: leaderboards (owner request 2026-12-09). What the OBS source
 * receives: display names and numbers only — never ids, balances of anyone
 * outside the top, or anything private.
 */
export const LEADERBOARD_KEYS = [
  'tickets',
  'qp',
  'giveawayQp',
  'loyaltyQp',
  'quiz',
  'coin',
] as const;
export type LeaderboardKey = (typeof LEADERBOARD_KEYS)[number];

/** Rows per board sent to OBS. */
export const LEADERBOARD_OVERLAY_ROWS = 10;

export interface LeaderboardRow {
  /** Competition ranking: equal values share a rank (1, 1, 3…). */
  rank: number;
  name: string;
  value: number;
  /**
   * Second figure: tickets → chance in basis points of 1 % (0–10000, ×0.01 %);
   * quiz → podiums; others → null.
   */
  extra: number | null;
}

export interface LeaderboardBoard {
  key: LeaderboardKey;
  rows: LeaderboardRow[];
}

export interface LeaderboardPublicState {
  type: 'leaderboard';
  scope: 'leaderboard';
  v: 1;
  serverNow: number;
  epoch: string;
  seq: number;
  mode: 'production' | 'demo' | null;
  /** Name of the giveaway season the tickets board belongs to. */
  season: string | null;
  boards: LeaderboardBoard[];
}
