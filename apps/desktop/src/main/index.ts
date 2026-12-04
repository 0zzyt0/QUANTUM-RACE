import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { ZodError } from 'zod';
import { isDomainError, type DataEnvironment } from '@quantum-race/shared';
import {
  openDatabase,
  getActiveConfig,
  verifyAuditChain,
  type OpenedDatabase,
} from '@quantum-race/database';
import { IPC_CHANNEL, ipcRequests, type IpcMethod, type IpcResult } from '../shared/ipc.js';
import * as svc from './services.js';

// ---------------------------------------------------------------------------
// Data location & mode (production vs isolated demo database)
// ---------------------------------------------------------------------------

const dataDir = process.env.QR_DATA_DIR || join(app.getPath('userData'), 'data');
const modeFile = join(dataDir, 'mode.json');
const dbFile = (mode: DataEnvironment) =>
  join(dataDir, mode === 'demo' ? 'quantum-race.demo.sqlite' : 'quantum-race.sqlite');

function readMode(): DataEnvironment {
  if (process.env.QR_DEMO_MODE === 'true') return 'demo';
  try {
    const m = JSON.parse(readFileSync(modeFile, 'utf8')) as { mode?: string };
    return m.mode === 'demo' ? 'demo' : 'production';
  } catch {
    return 'production';
  }
}

let current: OpenedDatabase | null = null;

async function openMode(mode: DataEnvironment): Promise<void> {
  current?.close();
  current = null;
  mkdirSync(dataDir, { recursive: true });
  current = await openDatabase({
    filename: dbFile(mode),
    environment: mode,
    backupDir: join(dataDir, 'backups'),
  });
  writeFileSync(modeFile, JSON.stringify({ mode }));
}

function db() {
  if (!current) throw new Error('database not open');
  return current.db;
}

// ---------------------------------------------------------------------------
// IPC: single validated entry point
// ---------------------------------------------------------------------------

type Handler = (payload: never) => unknown | Promise<unknown>;

const handlers: { [M in IpcMethod]: Handler } = {
  'app.info': () => ({
    version: app.getVersion(),
    mode: current?.environment ?? 'production',
    platform: process.platform,
    electron: process.versions.electron,
  }),
  'app.setMode': async (p: { mode: DataEnvironment }) => {
    await openMode(p.mode);
    return { mode: p.mode };
  },
  'dashboard.get': () => svc.getDashboard(db(), Date.now()),
  'viewers.list': (p: { search: string; limit: number; offset: number }) =>
    svc.listViewers(db(), p.search, p.limit, p.offset),
  'qp.adjust': (p: {
    userId: number;
    kind: 'giveaway' | 'loyalty';
    amount: number;
    reason: string;
  }) => svc.manualQpAdjust(db(), p, Date.now()),
  'qp.recent': (p: { limit: number }) => svc.recentQp(db(), p.limit),
  'season.current': () => svc.getCurrentSeason(db()),
  'season.createMonthly': (p: { prizeSummary?: string }) =>
    svc.createMonthly(db(), p.prizeSummary, Date.now()),
  'season.open': (p: { seasonId: number }) => svc.seasonOps.open(db(), p.seasonId, Date.now()),
  'season.lock': (p: { seasonId: number }) => svc.seasonOps.lock(db(), p.seasonId, Date.now()),
  'season.cancel': (p: { seasonId: number; reason: string }) =>
    svc.seasonOps.cancel(db(), p.seasonId, p.reason, Date.now()),
  'tickets.standings': (p: { seasonId?: number }) => svc.getStandings(db(), p.seasonId),
  'tickets.adjust': (p: { userId: number; amount: number; reason: string }) =>
    svc.manualTicketAdjust(db(), p, Date.now()),
  'config.get': () => getActiveConfig(db()),
  'config.save': (p: { config: unknown; acknowledgePaidAdvantage: boolean }) =>
    svc.saveRules(db(), p.config, p.acknowledgePaidAdvantage, Date.now()),
  'audit.list': (p: { limit: number }) => svc.listAudit(db(), p.limit),
  'audit.verify': () => verifyAuditChain(db()),
  'demo.seed': (p: { size: number; distribution: 'equal' | 'realistic' | 'whale' }) =>
    svc.demoSeed(db(), p.size, p.distribution, Date.now()),
  'demo.tick': (p: { count: number }) => svc.demoTicks(db(), p.count, Date.now()),
  'demo.reset': async () => {
    if (current?.environment !== 'demo') throw new Error('DEMO_ONLY');
    current.close();
    current = null;
    for (const suffix of ['', '-wal', '-shm']) {
      const f = dbFile('demo') + suffix;
      if (existsSync(f)) rmSync(f);
    }
    await openMode('demo');
    return { reset: true };
  },
};

function registerIpc() {
  ipcMain.handle(
    IPC_CHANNEL,
    async (event, method: unknown, payload: unknown): Promise<IpcResult<unknown>> => {
      // Only accept calls from our own top-level window.
      const url = event.senderFrame?.url ?? '';
      if (!(
        url.startsWith('file://') || url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '\0')
      )) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'untrusted sender' } };
      }
      if (typeof method !== 'string' || !Object.hasOwn(ipcRequests, method)) {
        return { ok: false, error: { code: 'INVALID_ARGUMENT', message: 'unknown method' } };
      }
      const m = method as IpcMethod;
      try {
        const input = ipcRequests[m].parse(payload ?? {});
        const data = await (handlers[m] as (p: unknown) => unknown)(input);
        return { ok: true, data };
      } catch (e) {
        if (e instanceof ZodError)
          return {
            ok: false,
            error: { code: 'INVALID_ARGUMENT', message: e.issues[0]?.message ?? 'invalid' },
          };
        if (isDomainError(e)) return { ok: false, error: { code: e.code, message: e.message } };
        console.error(`[ipc] ${m} failed`, e);
        return {
          ok: false,
          error: { code: 'INTERNAL', message: e instanceof Error ? e.message : 'internal error' },
        };
      }
    },
  );
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#050B14',
    title: 'QUANTUM RACE',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());

  // Never open new windows or navigate away from the app; external links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
  return win;
}

app.whenReady().then(async () => {
  // Deny every permission request (camera, mic, notifications, …).
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  await openMode(readMode());
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  current?.close();
  current = null;
  if (process.platform !== 'darwin') app.quit();
});
