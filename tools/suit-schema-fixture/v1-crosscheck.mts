// SQP-003: checks a database file written by the Rust `suit-economy` crate
// with the v1 TypeScript code: audit hash chain, QP cache vs ledger, and
// wallet balances. v1 `openDatabase` refuses SUIT migrations, so the file is
// opened read-only with the plain driver.
// Usage: pnpm exec tsx tools/suit-schema-fixture/v1-crosscheck.mts <file.sqlite>
import Database from 'better-sqlite3';
import { createRequire } from 'node:module';
import type * as DrizzleSqlite from 'drizzle-orm/better-sqlite3';
import { verifyAuditChain } from '@quantum-race/database';
import { reconcileBalances, getQpBalance } from '@quantum-race/quantum-economy';
import { getWalletBalance } from '@quantum-race/ticket-engine';

// drizzle-orm is a dependency of the v1 database package, not of the root.
const fromDatabase = createRequire(import.meta.resolve('@quantum-race/database'));
const { drizzle } = fromDatabase('drizzle-orm/better-sqlite3') as typeof DrizzleSqlite;

const file = process.argv[2];
if (!file) throw new Error('usage: v1-crosscheck.mts <file.sqlite>');
const client = new Database(file, { readonly: true });
const db = Object.assign(drizzle(client), { $client: client }) as never;
const audit = verifyAuditChain(db);
const mismatches = reconcileBalances(db);
const users = client.prepare('SELECT id, login FROM users ORDER BY id').all() as {
  id: number;
  login: string;
}[];
const wallets = users.map((u) => ({
  login: u.login,
  qc: Object.values(getQpBalance(db, u.id))
    .slice(0, 2)
    .reduce((a, b) => a + b, 0),
  tickets: getWalletBalance(db, u.id),
}));
console.log(JSON.stringify({ audit, mismatches, wallets }));
if (!audit.ok || mismatches.length) process.exit(1);
