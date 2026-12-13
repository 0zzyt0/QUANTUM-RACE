import type { Db } from './connection.js';
import { getEnvironment } from './connection.js';
import { DomainError } from '@quantum-race/shared';

export type ExportKind = 'viewers' | 'balances' | 'tickets';
export type ExportFormat = 'csv' | 'json';

const QUERIES: Record<ExportKind, string> = {
  viewers:
    'SELECT login, display_name, is_follower, created_at, updated_at FROM users WHERE anonymized_at IS NULL ORDER BY id',
  balances:
    'SELECT u.login, q.giveaway_qp, q.loyalty_qp, q.lifetime_giveaway_qp, q.lifetime_loyalty_qp FROM quantum_balances q JOIN users u ON u.id = q.user_id WHERE u.anonymized_at IS NULL ORDER BY u.id',
  tickets:
    'SELECT u.login, s.name AS season, t.tickets, t.loyalty_bonus_tickets FROM ticket_balances t JOIN users u ON u.id = t.user_id JOIN giveaway_seasons s ON s.id = t.season_id WHERE u.anonymized_at IS NULL ORDER BY s.id, u.id',
};

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  // Spreadsheet formula injection is possible even in quoted CSV cells.
  if (typeof value === 'string' && /^[\s]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

/** Fixed allowlist: no arbitrary SQL, credentials, draw seeds or internal Twitch IDs. */
export function exportReport(db: Db, kind: ExportKind, format: ExportFormat): string {
  const stmt = db.$client.prepare(QUERIES[kind]);
  const columns = stmt.columns().map((column) => column.name);
  const rows = stmt.all() as Record<string, unknown>[];
  if (format === 'json') {
    return JSON.stringify({ version: 1, environment: getEnvironment(db), kind, rows }, null, 2);
  }
  return (
    [
      columns.map(csvCell).join(','),
      ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(',')),
    ].join('\r\n') + '\r\n'
  );
}

/** Individual structured access report, not a complete GDPR discovery or deletion.
 * Historical free-text, externally published records and backups require manual review.
 * Never include another participant's data, tokens, private notes or sealed seeds.
 */
export function exportViewerData(db: Db, twitchUserId: string): string {
  if (!/^[0-9]{1,20}$/.test(twitchUserId)) {
    throw new DomainError('INVALID_ARGUMENT', 'Invalid Twitch user ID');
  }
  const viewer = db.$client
    .prepare(
      'SELECT id, twitch_user_id, login, display_name, is_follower, created_at, updated_at, anonymized_at FROM users WHERE twitch_user_id = ?',
    )
    .get(twitchUserId) as { id: number } | undefined;
  if (!viewer) throw new DomainError('INVALID_ARGUMENT', 'Viewer not found');
  const id = viewer.id;
  const rows = (sql: string) => db.$client.prepare(sql).all(id);
  return JSON.stringify(
    {
      version: 1,
      environment: getEnvironment(db),
      scope: 'structured_viewer_data',
      limitations: ['historical_free_text', 'external_publications', 'other_backups'],
      viewer,
      subscription: rows(
        'SELECT tier, is_gift, updated_at FROM subscription_status WHERE user_id = ?',
      ),
      subscriptionEvents: rows(
        'SELECT kind, tier, quantity, months, loyalty_qp, outcome, at FROM subscription_events WHERE user_id = ?',
      ),
      gifts: rows(
        'SELECT tier, quantity, loyalty_qp_awarded, received_at FROM gift_subscription_events WHERE gifter_user_id = ?',
      ),
      presence: rows(
        'SELECT category, started_at, ended_at, minutes, method FROM presence_intervals WHERE user_id = ?',
      ),
      quantumBalances: rows(
        'SELECT giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at FROM quantum_balances WHERE user_id = ?',
      ),
      quantumTransactions: rows(
        'SELECT kind, amount, source, rule_version, created_at FROM quantum_transactions WHERE user_id = ? ORDER BY id',
      ),
      ticketBalances: rows(
        'SELECT season_id, tickets, loyalty_bonus_tickets, updated_at FROM ticket_balances WHERE user_id = ?',
      ),
      ticketTransactions: rows(
        'SELECT season_id, amount, source, created_at FROM ticket_transactions WHERE user_id = ? ORDER BY id',
      ),
      ticketWalletTransactions: rows(
        'SELECT amount, source, created_at FROM ticket_wallet_transactions WHERE user_id = ? ORDER BY id',
      ),
      quizResults: rows(
        'SELECT quiz_session_id, position, score, tickets_awarded FROM quiz_results WHERE user_id = ?',
      ),
      quizWalletResults: rows(
        `SELECT q.quiz_id, q.rewarded_at, json_extract(r.value, '$.position') AS position,
          json_extract(r.value, '$.score') AS score,
          json_extract(r.value, '$.tickets') AS tickets_awarded
          FROM quiz_wallet_rewards q, json_each(q.results_json) r
          WHERE json_extract(r.value, '$.userId') = ? ORDER BY q.id`,
      ),
      ships: rows('SELECT ship_id, updated_at FROM ship_preferences WHERE user_id = ?'),
      drawEntries: rows(
        'SELECT draw_id, name, weight FROM giveaway_snapshot_entries WHERE user_id = ?',
      ),
      eventReceipts: db.$client
        .prepare(
          'SELECT event_type, outcome, sent_at, received_at FROM twitch_event_receipts WHERE twitch_user_id = ?',
        )
        .all(twitchUserId),
    },
    null,
    2,
  );
}
