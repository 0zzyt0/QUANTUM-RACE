#!/usr/bin/env tsx
// QR-042 review O4: render the BUILT overlay bundle (apps/overlay/dist) in
// Chromium (Electron, the same engine family as the OBS browser source) and
// check the coin source end to end:
//   idle is empty, voting shows the live numbers, the spin rotates and lands,
//   reduced motion only swaps faces, and a closed app blanks the source (O1).
// Needs a display (xvfb-run -a on Linux CI). Run after `pnpm build`.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { DEFAULT_BANNER_TEMPLATE } from '@quantum-race/shared';
import {
  BannerHub,
  COIN_SPIN_MS,
  CoinHub,
  SessionHub,
  startOverlayServer,
  type CoinRoundInput,
} from '@quantum-race/overlay-server';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'apps', 'overlay', 'dist');
if (!existsSync(join(dist, 'index.html'))) {
  console.error('Build the overlay first (pnpm build).');
  process.exit(1);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  if (!ok) failures.push(what);
};

const tokens = {
  race: 'r'.repeat(24) + '-race-token-for-smoke-0001',
  hud: 'h'.repeat(24) + '-hud-token-for-smoke-00001',
  coin: 'c'.repeat(24) + '-coin-token-for-smoke-0001',
  banner: 'b'.repeat(24) + '-banner-token-for-smoke-01',
};
const coin = new CoinHub();
// QR-043: the giveaway banner with a real (tiny) managed PNG.
const work0 = mkdtempSync(join(tmpdir(), 'qr-banner-img-'));
const png16 = (() => {
  const raw = Buffer.alloc((16 * 3 + 1) * 16, 0x80);
  for (let y = 0; y < 16; y++) raw[y * 49] = 0;
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const v of b) {
      c ^= v;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (t: string, d: Buffer) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t, 'latin1'), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([l, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(16, 0);
  ihdr.writeUInt32BE(16, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
})();
const imageId = createHash('sha256').update(png16).digest('hex') + '.png';
writeFileSync(join(work0, imageId), png16);
const banner = new BannerHub((id) => (id === imageId ? join(work0, id) : null));
let server = await startOverlayServer({
  hub: new SessionHub(),
  coin,
  banner,
  tokens,
  staticDir: dist,
  port: 0,
});
const port = server.port;
const tick = setInterval(() => coin.tick(), 250);

// A tiny Electron main that opens the requested pages with remote debugging.
const work = mkdtempSync(join(tmpdir(), 'qr-coin-browser-'));
writeFileSync(
  join(work, 'main.cjs'),
  `const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  for (const url of JSON.parse(process.env.QR_URLS)) {
    const w = new BrowserWindow({ width: 960, height: 540, show: true, transparent: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    w.webContents.setZoomFactor(0.5);
    void w.loadURL(url);
  }
});`,
);
writeFileSync(
  join(work, 'package.json'),
  JSON.stringify({ name: 'qr-coin-smoke', main: 'main.cjs' }),
);
const debugPort = 9300 + Math.floor((Date.now() / 1000) % 600);
const base = `http://127.0.0.1:${port}/overlay/coin?lang=es&token=${encodeURIComponent(tokens.coin)}`;
const electron = join(
  root,
  'apps',
  'desktop',
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron',
);
const child = spawn(electron, [work, '--no-sandbox', `--remote-debugging-port=${debugPort}`], {
  env: {
    ...process.env,
    QR_URLS: JSON.stringify([
      base,
      `${base}&motion=reduced`,
      `http://127.0.0.1:${port}/overlay/banner?lang=es&token=${encodeURIComponent(tokens.banner)}`,
      `http://127.0.0.1:${port}/overlay/banner?lang=es&export=1&variant=poster&token=${encodeURIComponent(tokens.banner)}`,
    ]),
  },
  shell: process.platform === 'win32',
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

interface Page {
  eval<T>(expr: string): Promise<T>;
}
async function pages(): Promise<{
  full: Page;
  reduced: Page;
  bannerView: Page;
  exportView: Page;
}> {
  for (let i = 0; i < 40; i++) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()) as Array<{
        type: string;
        url: string;
        webSocketDebuggerUrl: string;
      }>;
      const p = list.filter((x) => x.type === 'page' && x.url.includes('/overlay/coin'));
      const bannerPage = list.find(
        (x) =>
          x.type === 'page' && x.url.includes('/overlay/banner') && !x.url.includes('export=1'),
      );
      const exportPage = list.find((x) => x.type === 'page' && x.url.includes('export=1'));
      if (p.length === 2 && bannerPage && exportPage) {
        const open = async (u: string): Promise<Page> => {
          const ws = new WebSocket(u);
          await new Promise((r) => ws.once('open', r));
          let id = 0;
          const pending = new Map<number, (v: unknown) => void>();
          ws.on('message', (m) => {
            const d = JSON.parse(String(m)) as {
              id?: number;
              result?: { result?: { value?: unknown } };
            };
            if (d.id && pending.has(d.id)) {
              pending.get(d.id)!(d.result?.result?.value);
              pending.delete(d.id);
            }
          });
          return {
            eval: <T,>(expression: string) =>
              new Promise<T>((r) => {
                const i = ++id;
                pending.set(i, r as (v: unknown) => void);
                ws.send(
                  JSON.stringify({
                    id: i,
                    method: 'Runtime.evaluate',
                    params: { expression, returnByValue: true },
                  }),
                );
              }),
          };
        };
        const reduced = p.find((x) => x.url.includes('motion=reduced'))!;
        const full = p.find((x) => !x.url.includes('motion=reduced'))!;
        return {
          full: await open(full.webSocketDebuggerUrl),
          reduced: await open(reduced.webSocketDebuggerUrl),
          bannerView: await open(bannerPage.webSocketDebuggerUrl),
          exportView: await open(exportPage.webSocketDebuggerUrl),
        };
      }
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`the browser pages did not open\n${log}`);
}

const stage = (p: Page) => p.eval<boolean>(`!!document.querySelector('.coin-stage')`);
const text = (p: Page) => p.eval<string>(`document.body.innerText`);
const transform = (p: Page) =>
  p.eval<string>(`document.querySelector('.coin')?.style.transform ?? ''`);
const bodyBg = (p: Page) => p.eval<string>(`getComputedStyle(document.body).backgroundColor`);

try {
  const { full, reduced, bannerView, exportView } = await pages();
  await sleep(2000);
  // Idle: nothing painted, transparent page.
  check(!(await stage(full)), 'idle should render nothing');
  check(
    /rgba\(0, 0, 0, 0\)|transparent/.test(await bodyBg(full)),
    'idle background should be transparent',
  );

  const now = Date.now();
  const round: CoinRoundInput = {
    id: 'smoke-1',
    mode: 'demo',
    state: 'open',
    kind: 'qp',
    amount: 50,
    closesAt: now + 60_000,
    heads: 23,
    tails: 11,
    winner: null,
    awarded: 0,
  };
  coin.update(round);
  await sleep(1500);
  check(await stage(full), 'voting should render the stage');
  const t1 = await text(full);
  check(
    t1.includes('68%') && t1.includes('32%'),
    `voting should show 68%/32% (got ${JSON.stringify(t1.slice(0, 200))})`,
  );
  check(t1.includes('DEMO'), 'demo badge missing');

  // Settle with a heads win: the coin spins for 10 s, then shows the result.
  coin.update({ ...round, state: 'settled', endedAt: Date.now(), winner: 'heads', awarded: 23 });
  await sleep(2500);
  const a = await transform(full);
  await sleep(1200);
  const b = await transform(full);
  check(/rotateY\(/.test(a) && a !== b, `the coin should be rotating (got ${a} / ${b})`);
  const r = await transform(reduced);
  check(/rotateY\((0|180)deg\)/.test(r), `reduced motion should only swap faces (got ${r})`);
  check(!(await text(full)).includes('23 espectadores'), 'credited shown before the spin ended');
  await sleep(COIN_SPIN_MS - 2500 - 1200 + 1500);
  const t2 = await text(full);
  check(t2.includes('23 espectadores'), 'result should show the credited viewers');
  check(/rotateY\((5040|0)deg\)/.test(await transform(full)), 'the coin should land on heads');

  // QR-043 banner: hidden → nothing; shown → card with prize and the served image.
  const bannerShown = () =>
    bannerView.eval<boolean>(`!!document.querySelector('[data-testid="giveaway-banner"]')`);
  check(!(await bannerShown()), 'no giveaway: the banner source must be empty');
  const bannerState = {
    visible: true,
    mode: 'demo' as const,
    phase: 'open' as const,
    name: 'Sorteo de prueba',
    prize: 'Aurora MR',
    description: 'Nave de inicio',
    value: '',
    instructions: '',
    entryCommands: { reserve: 'entrar', release: 'salir' },
    timezone: 'Europe/Madrid',
    opensAt: Date.now(),
    cutoffAt: Date.now() + 3_600_000,
    drawAt: Date.now() + 4_000_000,
    participants: 3,
    totalTickets: '76',
    imageId,
    logoId: null,
    template: DEFAULT_BANNER_TEMPLATE,
  };
  banner.update(bannerState);
  await sleep(1500);
  const bt = await bannerView.eval<string>(`document.body.innerText`);
  check(await bannerShown(), 'a visible banner must render');
  check(bt.includes('!entrar 1') && bt.includes('!salir 1'), 'wallet commands missing from banner');
  check(bt.includes('Aurora MR') && bt.includes('Sorteo de prueba'), 'banner text missing');
  check(
    await bannerView.eval<boolean>(
      `[...document.images].some((i) => i.complete && i.naturalWidth === 16)`,
    ),
    'the banner image must load from the overlay server',
  );
  // PNG export page (review S7): renders even when hidden and reports readiness.
  check(
    (await exportView.eval<string>(`document.body.dataset.bannerReady ?? ''`)) === '1',
    'the export page must report that the banner is fully drawn',
  );
  banner.update({ ...bannerState, visible: false });
  await sleep(2500); // exit animation; timers run at ≤ 1 Hz in a hidden test window
  check(!(await bannerShown()), 'a hidden banner must disappear (after its exit animation)');
  check(
    await exportView.eval<boolean>(`!!document.querySelector('[data-testid="giveaway-banner"]')`),
    'the export page renders a hidden banner',
  );
  banner.update(bannerState);
  await sleep(800);

  // O1: the app closes during the result: the source goes blank within a few seconds.
  clearInterval(tick);
  await server.close();
  await sleep(4500);
  check(!(await stage(full)), 'a closed app must blank the source (review O1)');
  check(!(await bannerShown()), 'a closed app must blank the banner source');
  // A new app instance with another key: the old URL never shows anything again.
  server = await startOverlayServer({
    hub: new SessionHub(),
    coin,
    banner,
    tokens: {
      ...tokens,
      coin: 'k'.repeat(24) + '-rotated-coin-token-000001',
      banner: 'z'.repeat(24) + '-rotated-banner-token-0001',
    },
    staticDir: dist,
    port,
  });
  coin.update({ ...round, id: 'smoke-2', closesAt: Date.now() + 60_000 });
  await sleep(6000);
  check(!(await stage(full)), 'a rotated key must not show the new round');
} catch (e) {
  failures.push(e instanceof Error ? e.message : String(e));
} finally {
  clearInterval(tick);
  child.kill();
  await server.close().catch(() => undefined);
  await sleep(500);
  rmSync(work, { recursive: true, force: true });
  rmSync(work0, { recursive: true, force: true });
}
if (failures.length > 0) {
  console.error(`Coin browser smoke test FAILED:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(
  'Coin + banner browser smoke test passed (built bundle: idle, voting, spin, reduced motion, result, banner show/hide/image, disconnect, key rotation)',
);
