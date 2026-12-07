#!/usr/bin/env node
// Startup smoke test (review of the packaging fix): launch the BUILT desktop
// app with an empty data folder, give it time to load every module and run the
// database migrations, then check it is still running, logged no load error,
// and created its database. Needs a display (use xvfb-run on Linux CI).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../apps/desktop/', import.meta.url));
const electron = join(
  desktop,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron',
);
const dataDir = mkdtempSync(join(tmpdir(), 'qr-smoke-'));
const waitMs = Number(process.env.QR_SMOKE_WAIT_MS ?? 15000);

const child = spawn(electron, [desktop, '--no-sandbox'], {
  env: { ...process.env, QR_DATA_DIR: dataDir, NODE_OPTIONS: '' },
  shell: process.platform === 'win32',
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));
let exited = null;
child.on('exit', (code) => (exited = code));

await new Promise((r) => setTimeout(r, waitMs));
const failures = [];
if (exited !== null) failures.push(`the app exited early (code ${exited})`);
if (/App threw an error|ERR_UNSUPPORTED|Cannot find module|SyntaxError/.test(log)) {
  failures.push('a load error was logged');
}
if (!existsSync(join(dataDir, 'quantum-race.sqlite'))) failures.push('no database was created');
child.kill();
await new Promise((r) => setTimeout(r, 1000));
rmSync(dataDir, { recursive: true, force: true });
if (failures.length > 0) {
  console.error(`Startup smoke test FAILED: ${failures.join('; ')}\n--- log ---\n${log}`);
  process.exit(1);
}
console.log(`Startup smoke test passed (${waitMs} ms, database created, no load errors)`);
