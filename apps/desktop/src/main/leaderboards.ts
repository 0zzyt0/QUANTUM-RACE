/**
 * QR-054 — leaderboards (owner 2026-12-09): most tickets in the open giveaway,
 * most giveaway QP and loyalty QP, most QUIZ! wins, most Heads or Tails rounds
 * won. Read-only queries over the ledgers; nothing here changes a balance.
 *
 * - tickets: the open season's standings (tickets that COUNT in the draw, the
 *   same numbers as `!chance`); extra = chance in hundredths of a percent.
 * - giveawayQp / loyaltyQp: current balances.
 * - quiz: rewarded QUIZ! results (live games once their podium was rewarded,
 *   and imported results): wins (1st places), extra = podiums, then points.
 * - coin: Heads or Tails rounds won (one reward per winning voter per round,
 *   event id `coin:<round>:<user>` in the QP or ticket ledger).
 */
import { desc, eq, gt, gte, sql } from 'drizzle-orm';
import {
  type Db,
  getActiveConfig,
  getEnvironment,
  quantumBalances,
  users,
} from '@quantum-race/database';
import { getOpenSeason, seasonStandings } from '@quantum-race/ticket-engine';
import {
  LEADERBOARD_KEYS,
  LEADERBOARD_OVERLAY_ROWS,
  type LeaderboardBoard,
  type LeaderboardKey,
} from '@quantum-race/shared';

export interface BoardEntry {
  name: string;
  value: number;
  extra: number | null;
  /** Tie-breakers after value (larger first), then name. */
  tie?: number[];
}

/** Competition ranking (1, 1, 3…) on `value` then the tie-breakers. */
function rank(entries: BoardEntry[], limit: number) {
  const sorted = [...entries].sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    const ta = a.tie ?? [];
    const tb = b.tie ?? [];
    for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
      if ((tb[i] ?? 0) !== (ta[i] ?? 0)) return (tb[i] ?? 0) - (ta[i] ?? 0);
    }
    return a.name.localeCompare(b.name);
  });
  const key = (e: BoardEntry) => [e.value, ...(e.tie ?? [])].join(':');
  let prev = '';
  let r = 0;
  return sorted.slice(0, limit).map((e, i) => {
    if (key(e) !== prev) r = i + 1;
    prev = key(e);
    return { rank: r, name: e.name.slice(0, 25), value: e.value, extra: e.extra };
  });
}

const name = (displayName: string | null, login: string) => displayName || login;

function ticketsBoard(db: Db, at: number): { season: string | null; entries: BoardEntry[] } {
  const season = getOpenSeason(db);
  if (!season) return { season: null, entries: [] };
  let st: ReturnType<typeof seasonStandings>;
  try {
    st = seasonStandings(db, season.id, getActiveConfig(db, at));
  } catch {
    return { season: season.name, entries: [] }; // never guess when the data disagree
  }
  const total = BigInt(st.totalTickets);
  return {
    season: season.name,
    entries: st.standings
      .filter((s) => s.drawTickets > 0)
      .map((s) => ({
        name: name(s.displayName, s.login),
        value: s.drawTickets,
        // Hundredths of a percent, rounded down (exact integers).
        extra: total > 0n ? Number((BigInt(s.drawTickets) * 10_000n) / total) : 0,
      })),
  };
}

/**
 * Review L1: membership of the top `limit` must not depend on row order among
 * equal balances. Read every balance at or above the `limit`-th value (so a
 * tie at the cut-off is complete), then `rank` applies its full comparator.
 */
function qpBoard(
  db: Db,
  column: 'giveawayQp' | 'loyaltyQp' | 'unified',
  limit: number,
): BoardEntry[] {
  const col =
    column === 'unified'
      ? sql<number>`(${quantumBalances.giveawayQp} + ${quantumBalances.loyaltyQp})`
      : sql<number>`${quantumBalances[column]}`;
  const cut = db
    .select({ value: col })
    .from(quantumBalances)
    .where(gt(col, 0))
    .orderBy(desc(col))
    .limit(1)
    .offset(Math.max(0, limit - 1))
    .get();
  return db
    .select({ value: col, displayName: users.displayName, login: users.login })
    .from(quantumBalances)
    .innerJoin(users, eq(users.id, quantumBalances.userId))
    .where(gte(col, Math.max(1, cut?.value ?? 1)))
    .all()
    .map((r) => ({ name: name(r.displayName, r.login), value: r.value, extra: null }));
}

function quizBoard(db: Db): BoardEntry[] {
  // The wallet transition keeps historical session results in place. New
  // receipts contain one JSON podium per game, including zero-ticket places.
  // Aggregate both stores by stable user id before ranking and projecting.
  const rows = db.$client
    .prepare(
      `
    WITH podiums AS (
      SELECT user_id, position, score FROM quiz_results WHERE position BETWEEN 1 AND 3
      UNION ALL
      SELECT j.value ->> '$.userId', j.value ->> '$.position', j.value ->> '$.score'
        FROM quiz_wallet_rewards w, json_each(w.results_json) j
        WHERE j.value ->> '$.position' BETWEEN 1 AND 3
    )
    SELECT u.display_name AS displayName, u.login AS login, sum(p.position = 1) AS wins,
           count(*) AS podiums, sum(p.score) AS points
      FROM podiums p JOIN users u ON u.id = p.user_id
      GROUP BY p.user_id
  `,
    )
    .all() as Array<{
    displayName: string | null;
    login: string;
    wins: number;
    podiums: number;
    points: number;
  }>;
  return rows
    .map((r) => ({
      name: name(r.displayName, r.login),
      value: Number(r.wins),
      extra: Number(r.podiums),
      tie: [Number(r.podiums), Number(r.points)],
    }))
    .filter((e) => e.value > 0 || (e.extra ?? 0) > 0);
}

function coinBoard(db: Db): BoardEntry[] {
  // RECORDED coin rewards (review L2): one per winning voter per round (unique
  // event id) in the QP or ticket ledger. A win whose payout was paused or
  // failed is not counted. The range on event_id uses the unique index
  // (LIKE would scan both ledgers on every refresh).
  const rows = db.$client
    .prepare(
      `SELECT u.display_name AS displayName, u.login AS login, count(*) AS wins
         FROM (SELECT user_id FROM quantum_transactions
                WHERE event_id >= 'coin:' AND event_id < 'coin;'
               UNION ALL
               SELECT user_id FROM ticket_transactions
                WHERE event_id >= 'coin:' AND event_id < 'coin;'
               UNION ALL
               SELECT user_id FROM ticket_wallet_transactions
                WHERE event_id >= 'wallet:reward:coin:' AND event_id < 'wallet:reward:coin;'
                  AND source = 'community_event' AND amount > 0) w
         JOIN users u ON u.id = w.user_id
        GROUP BY w.user_id`,
    )
    .all() as Array<{ displayName: string | null; login: string; wins: number }>;
  return rows.map((r) => ({ name: name(r.displayName, r.login), value: r.wins, extra: null }));
}

export interface LeaderboardsView {
  mode: 'production' | 'demo';
  season: string | null;
  boards: LeaderboardBoard[];
}

/** Every board, `limit` rows each (the page shows more than OBS). */
export function leaderboards(db: Db, at: number, limit = 50): LeaderboardsView {
  const t = ticketsBoard(db, at);
  const unified = getActiveConfig(db, at).tickets.unifiedQp === true;
  const raw: Record<LeaderboardKey, BoardEntry[]> = {
    tickets: t.entries,
    giveawayQp: qpBoard(db, 'giveawayQp', limit),
    loyaltyQp: qpBoard(db, 'loyaltyQp', limit),
    qp: unified ? qpBoard(db, 'unified', limit) : [],
    quiz: quizBoard(db),
    coin: coinBoard(db),
  };
  return {
    mode: getEnvironment(db),
    season: t.season,
    boards: LEADERBOARD_KEYS.filter((key) =>
      unified ? key !== 'giveawayQp' && key !== 'loyaltyQp' : key !== 'qp',
    ).map((key) => ({ key, rows: rank(raw[key], limit) })),
  };
}

/** The OBS projection: top rows of each board. */
export function leaderboardPublic(db: Db, at: number) {
  const v = leaderboards(db, at, LEADERBOARD_OVERLAY_ROWS);
  return { mode: v.mode, season: v.season, boards: v.boards };
}
