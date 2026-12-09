import type { Db } from './connection.js';
import { getEnvironment } from './connection.js';

export type ExportKind = 'viewers' | 'balances' | 'tickets';
export type ExportFormat = 'csv' | 'json';

const QUERIES: Record<ExportKind, string> = {
  viewers: 'SELECT login, display_name, is_follower, created_at, updated_at FROM users WHERE anonymized_at IS NULL ORDER BY id',
  balances: 'SELECT u.login, q.giveaway_qp, q.loyalty_qp, q.lifetime_giveaway_qp, q.lifetime_loyalty_qp FROM quantum_balances q JOIN users u ON u.id = q.user_id WHERE u.anonymized_at IS NULL ORDER BY u.id',
  tickets: 'SELECT u.login, s.name AS season, t.tickets, t.loyalty_bonus_tickets FROM ticket_balances t JOIN users u ON u.id = t.user_id JOIN giveaway_seasons s ON s.id = t.season_id WHERE u.anonymized_at IS NULL ORDER BY s.id, u.id',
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
  return [
    columns.map(csvCell).join(','),
    ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(',')),
  ].join('\r\n') + '\r\n';
}
