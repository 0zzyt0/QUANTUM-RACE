// SQP-002: writes the schema that QUANTUM PLAY v1 `openDatabase` creates on a
// fresh file, so the Rust runner in crates/suit-db can prove it builds the
// exact same tables, indexes and triggers (ADR-0023 §3 parity test).
//
// Usage: pnpm exec tsx tools/suit-schema-fixture/dump.mts <output.txt>
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '@quantum-race/database';

const out = process.argv[2];
if (!out) throw new Error('usage: dump.mts <output.txt>');
const dir = mkdtempSync(join(tmpdir(), 'suit-schema-'));
try {
  const opened = await openDatabase({ filename: join(dir, 'v1.sqlite'), environment: 'demo' });
  const rows = opened.db.$client
    .prepare(
      'SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name',
    )
    .all() as Array<{ type: string; name: string; tbl_name: string; sql: string }>;
  opened.close();
  const text = rows.map((r) => `#### ${r.type} ${r.name} ON ${r.tbl_name}\n${r.sql};\n`).join('\n');
  writeFileSync(out, text);
  console.log(`wrote ${rows.length} schema objects to ${out}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
