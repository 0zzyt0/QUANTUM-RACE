#!/usr/bin/env node
// Startup smoke test (review of the packaging fix): launch the BUILT desktop
// app with an empty data folder, give it time to load every module and run the
// database migrations, then check it is still running, logged no load error,
// and created its database. Needs a display (use xvfb-run on Linux CI).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

// QR-042: the OBS coin source is served and its read-only feed answers.
try {
  const cfg = JSON.parse(readFileSync(join(dataDir, 'overlay.json'), 'utf8'));
  const base = `http://127.0.0.1:${cfg.port}`;
  const page = await fetch(`${base}/overlay/coin`);
  if (page.status !== 200) failures.push(`/overlay/coin answered ${page.status}`);
  const { default: WebSocket } = await import('ws');
  const first = await new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${cfg.port}/ws?scope=coin&token=${encodeURIComponent(cfg.coinToken)}`,
      { headers: { Origin: base } },
    );
    const t = setTimeout(() => reject(new Error('no coin message')), 5000);
    ws.on('message', (m) => {
      clearTimeout(t);
      ws.close();
      resolve(JSON.parse(String(m)));
    });
    ws.on('error', reject);
  });
  if (first?.type !== 'coin') failures.push('the coin feed sent no coin state');
} catch (e) {
  failures.push(`coin source check failed: ${e instanceof Error ? e.message : e}`);
}
child.kill();
await new Promise((r) => setTimeout(r, 1000));
rmSync(dataDir, { recursive: true, force: true });
if (failures.length > 0) {
  console.error(`Startup smoke test FAILED: ${failures.join('; ')}\n--- log ---\n${log}`);
  process.exit(1);
}
console.log(
  `Startup smoke test passed (${waitMs} ms, database created, no load errors, OBS coin source answers)`,
);
