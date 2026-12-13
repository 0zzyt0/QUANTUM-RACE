import {
  buildAliasIndex,
  DEMO_CHAT_COMMANDS,
  parseCommand,
  DEFAULT_ALIASES,
  validateCommandAliases,
  upgradeCommandAliases,
} from '@quantum-race/chat-commands';
import { COIN_RESULT_MS, COIN_SPIN_MS } from '@quantum-race/overlay-server';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  safeStorage,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import { removeLegacyPublicDrawsFiles } from './legacy-cleanup.js';
import {
  getChatPublications,
  listCancellations,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import { join } from 'node:path';
import { copyFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import {
  BANNER_IMAGE_ID_RE,
  DomainError,
  formatZonedLocal,
  isDomainError,
  parseZonedLocal,
  zonedTimeToUtc,
  type DataEnvironment,
} from '@quantum-race/shared';
import {
  openDatabase,
  createBackup,
  inspectBackup,
  listScheduledBackups,
  runDailyBackup,
  pruneExpiredScheduledBackups,
  BACKUP_RETENTION_DAYS,
  exportReport,
  exportViewerData,
  pseudonymizeDemoViewer,
  type ExportKind,
  type ExportFormat,
  getSetting,
  listBlockedViewers,
  users,
  isEarningBlocked,
  setViewerBlocked,
  setSetting,
  stageDemoRestore,
  replaceClosedDemo,
  writeAudit,
  getActiveConfig,
  getLatestConfig,
  ensurePresencePolicy,
  getEarningControls,
  setEarningControl,
  type Db,
  verifyAuditChain,
  assertDemo,
  assertWalletEnabled,
  walletEnabled,
  productionWalletSince,
  getEnvironment,
  type OpenedDatabase,
} from '@quantum-race/database';
import { upsertViewer } from '@quantum-race/quantum-economy';
import { prizeAlreadyRecorded } from '@quantum-race/giveaway-engine';
import { getOpenSeason, getSeason } from '@quantum-race/ticket-engine';

/** Actor recorded for owner actions taken from the panel. */
const ADMIN = 'owner';
import es from '../../../../locales/es.json';
import en from '../../../../locales/en.json';
import {
  IPC_CHANNEL,
  ipcRequests,
  type IpcMethod,
  type IpcRequest,
  type IpcResult,
  type NovaSettingsDto,
  type SimpleGiveawayDto,
} from '../shared/ipc.js';
import * as simple from './simple-giveaway.js';
import { ImageRejected, MAX_IMAGE_BYTES, STORED_MAX_WIDTH, inspectImage } from './banner-image.js';
import {
  PLANNED_CONFIRMATION,
  SENSITIVE_METHODS,
  SerialQueue,
  isTrustedSender,
  type ExpectedRenderer,
} from './ipc-security.js';
import { DrawScheduler, raceInUse } from './draw-scheduler.js';
import { pinDrawChannel, prizeConfirmation } from './draw-guards.js';
import * as svc from './services.js';
import * as recreation from './recreational-race.js';
import * as recreationLobby from './recreation-lobby.js';
import { OverlayRuntime } from './overlay.js';
import { NovaRuntime } from './nova.js';
import { TwitchRuntime } from './twitch.js';
import { TwitchEventFeed } from './twitch-feed.js';
import { processTwitchNotice } from './twitch-events.js';
import { ChatBot } from './chatbot.js';
import { activateProductionWallet, previewWalletTransition } from './wallet-transition.js';
import { handleChatCommand, handleQuizAnswer, handleWalletDemoChat } from './chat.js';
import { PresenceTracker, awardPresenceBucket } from './presence.js';
import { appNow } from './clock.js';
import { AudioFeed } from './audio.js';
import * as subs from './sub-rewards.js';
import * as boards from './leaderboards.js';
import { type AudioEvent, type ShipId, type SubAlert } from '@quantum-race/shared';
import * as hangar from './hangar.js';
import * as quiz from './quiz.js';
import type { CoinDto } from '../shared/ipc.js';
import {
  coinInfo,
  coinOverlayInput,
  openCoin,
  demoCoinVotes,
  cancelCoin,
  tickCoin,
} from './coin.js';
import { getChannelFollowers, getStreamLive, type Role } from '@quantum-race/twitch-sdk';
import type { TwitchConfigDto } from '../shared/ipc.js';

// ---------------------------------------------------------------------------
// Data location & mode (production vs isolated demo database)
// ---------------------------------------------------------------------------

const dataDir = process.env.QR_DATA_DIR || join(app.getPath('userData'), 'data');
const modeFile = join(dataDir, 'mode.json');
const twitch = new TwitchRuntime(dataDir);
// Review J4: leftovers of the withdrawn QR-045 publisher (no token was ever created).
removeLegacyPublicDrawsFiles(dataDir);
/** Review K1: the pinned broadcaster channel right now (null when not connected). */
const broadcasterChannel = (): string | null =>
  twitch.eventsContext('broadcaster')?.channelId ?? null;
// Live Twitch events (QR-036): real database only, each event applied through
// the same serial queue as IPC, with a durable receipt.
/** Identity of a role's connection: account + channel (QR-036 review E3). */
const contextKey = (role: 'broadcaster' | 'bot') => {
  const c = twitch.eventsContext(role);
  // The authorization generation (QR-042 review O3, coordinates T2): signing in
  // again, even with the same account, is a new scope.
  // The bot also depends on the broadcaster sign-in (channel): both generations (T2).
  return c
    ? `${c.clientId}:${c.channelId}:${c.userId}#${twitch.generation(role)}#${twitch.generation('broadcaster')}`
    : null;
};

/**
 * Fence for work that crosses the serial queue (review E3): captured when the
 * event ARRIVES, re-checked inside the queue right before writing. The same
 * open database instance (a switch to demo and back opens a new one), still
 * the real database, and the same account/channel.
 */
function fence(role: 'broadcaster' | 'bot', extra: () => boolean = () => true) {
  const dbAt = current;
  const key = contextKey(role);
  return () =>
    !!dbAt &&
    current === dbAt &&
    dbAt.environment === 'production' &&
    key !== null &&
    contextKey(role) === key &&
    extra();
}

/** A distinct number per opened database instance (a mode round-trip opens a new one). */
/** Review R4: a race reveal that could not be recorded (shown to the owner). */
let revealError: { drawId: string; at: number } | null = null;
const dbIds = new WeakMap<object, number>();
let nextDbId = 1;
/**
 * Scope of work for a role (reviews B3, P1): the open REAL database instance
 * plus the role's account/channel. Null outside production or disconnected.
 */
function scopeOf(role: 'broadcaster' | 'bot'): string | null {
  const c = current;
  const key = contextKey(role);
  if (!c || c.environment !== 'production' || !key) return null;
  let id = dbIds.get(c);
  if (id === undefined) dbIds.set(c, (id = nextDbId++));
  return `${id}|${key}`;
}

const twitchFeed = new TwitchEventFeed({
  scope: () => scopeOf('broadcaster'),
  context: () => twitch.eventsContext('broadcaster'),
  production: () => current?.environment === 'production',
  apply: (notice, stillCurrent, receivedAt) => {
    const ok = fence('broadcaster', stillCurrent);
    return queue.run(() =>
      ok() ? processTwitchNotice(db(), notice, receivedAt) : ('not_production' as const),
    );
  },
  live: (c) => getStreamLive(c.clientId, c.token(), c.channelId),
});
// Chat bot (QR-012): its own EventSub connection with the bot account.
function commandAliases() {
  const saved = getSetting<unknown>(db(), 'chat_command_aliases_v1');
  return upgradeCommandAliases(saved ?? DEFAULT_ALIASES);
}

const chatBot = new ChatBot({
  commandIndex: () => buildAliasIndex(commandAliases()),
  context: () => twitch.eventsContext('bot'),
  production: () => current?.environment === 'production',
  scope: () => scopeOf('bot'),
  handle: (input, stillCurrent) => {
    const ok = fence('bot', stillCurrent);
    const appAt = appNow(); // arrival on the app clock (quiz, re-review L2)
    return queue.run(() => (ok() ? handleChatCommand(db(), { ...input, appAt }, tr) : null));
  },
  quizAnswer: (input, stillCurrent) => {
    const ok = fence('bot', stillCurrent);
    const appAt = appNow();
    return queue.run(() => {
      if (!ok()) return null;
      handleQuizAnswer(db(), { ...input, appAt });
      pushQuizOverlay();
      return null;
    });
  },
});
const botFeed = new TwitchEventFeed({
  scope: () => scopeOf('bot'),
  role: 'bot',
  context: () => twitch.eventsContext('bot'),
  production: () => current?.environment === 'production',
  apply: (notice, stillCurrent) => chatBot.onNotice(notice, stillCurrent),
});
// Estimated presence (QR-013): chat snapshots at interval boundaries while live.
const presence = new PresenceTracker({
  context: () => twitch.eventsContext('broadcaster'),
  botUserId: () => twitch.eventsContext('bot')?.userId ?? null,
  followers: (ctx) => getChannelFollowers(ctx.clientId, ctx.token(), ctx.channelId),
  production: () => current?.environment === 'production',
  scope: () => scopeOf('broadcaster'),
  intervalMinutes: () =>
    current ? getActiveConfig(current.db, Date.now()).presence.intervalMinutes : 5,
  award: (input, stillCurrent) => {
    const ok = fence('broadcaster', stillCurrent);
    return queue.run(() =>
      ok() ? awardPresenceBucket(db(), input) : { rewarded: 0, duplicates: 0 },
    );
  },
});
twitch.attachEvents(() => ({
  ...twitchFeed.info(),
  eventDiagnostics: twitchFeed.diagnostics(),
  chat: botFeed.info().state,
  chatDiagnostics: { ...botFeed.stats(), ...chatBot.stats, feedError: botFeed.info().error },
  presence: presence.info(),
}));

/** Chat text for a Heads or Tails round (QR-034), in the app language. */
function coinAnnouncement(round: CoinDto, phase: 'open' | 'end'): string {
  const kind = tr(`earning.${round.kind}`);
  if (phase === 'open') {
    return tr('chat.coinOpen', {
      amount: round.amount,
      kind,
      seconds: Math.max(0, Math.round((round.closesAt - Date.now()) / 1000)),
    });
  }
  if (round.state === 'cancelled') return tr('chat.coinCancelled');
  if (!round.winner) return tr('chat.coinTie', { heads: round.heads, tails: round.tails });
  return tr('chat.coinWin', {
    side: tr(round.winner === 'heads' ? 'chat.coinHeads' : 'chat.coinTails'),
    heads: round.heads,
    tails: round.tails,
    count: round.awarded,
    amount: round.amount,
    kind,
  });
}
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
let overlayRuntime: OverlayRuntime | null = null;

function overlay(): OverlayRuntime {
  if (!overlayRuntime) throw new Error('overlay runtime not started');
  return overlayRuntime;
}
let novaRuntime: NovaRuntime | null = null;

function nova(): NovaRuntime {
  if (!novaRuntime) throw new Error('nova runtime not started');
  return novaRuntime;
}
let mainWindow: BrowserWindow | null = null;
let lang: 'es' | 'en' = 'es';

const audioFeed = new AudioFeed();

async function openMode(mode: DataEnvironment): Promise<void> {
  audioFeed.reset();
  // A race loaded from one database must never keep playing over the other.
  overlayRuntime?.hub.unload();
  // Nothing queued or sampled for the old database may reach the new one.
  chatBot.reset();
  presence.reset();
  coinChatPending = null;
  overlayRuntime?.coin.update(null);
  overlayRuntime?.banner.update(null);
  overlayRuntime?.quiz.update(null);
  overlayRuntime?.leaderboard.update(null);
  overlayRuntime?.subalerts.update(null);
  autopilotReport = null;
  current?.close();
  current = null;
  mkdirSync(dataDir, { recursive: true });
  current = await openDatabase({
    filename: dbFile(mode),
    environment: mode,
    backupDir: join(dataDir, 'backups'),
  });
  ensurePresencePolicy(current.db, Date.now());
  if (mode === 'demo') {
    try {
      recreation.recoverRecreationalRaces(current.db, Date.now());
    } catch (error) {
      console.error('Recreational race recovery failed', error);
    }
  }
  writeFileSync(modeFile, JSON.stringify({ mode }));
  // QR-027 re-review L2: a question left open across a restart or mode switch
  // is voided (audited) — its answer window cannot be trusted any more.
  quizResultsIntent = null;
  pendingQuizReward = null;
  try {
    quiz.voidOpenQuestionAfterRestart(current.db, appNow());
  } catch {
    console.error('[quiz] could not void the open question after start');
  }
  pushQuizOverlay();
  pushLeaderboard(true);
  pushSubAlerts();
}

function pinLaunch() {
  return pinDrawChannel(() => ({
    database: current,
    scope: current?.environment === 'production' ? scopeOf('broadcaster') : null,
    channel: current?.environment === 'production' ? broadcasterChannel() : null,
  }));
}

function db() {
  if (!current) throw new Error('database not open');
  return current.db;
}

/**
 * Draw seeds are sealed with the OS credential store (Windows DPAPI via Electron
 * safeStorage). Production refuses to commit if encryption is unavailable; the
 * isolated demo database may fall back to an explicitly labelled plain encoding.
 */
const vault: SeedVault = {
  seal(seed) {
    if (safeStorage.isEncryptionAvailable())
      return `ss1:${safeStorage.encryptString(seed.toString('hex')).toString('base64')}`;
    if (current?.environment === 'demo') return `demo-plain:${seed.toString('hex')}`;
    throw new DomainError(
      'INTEGRITY_ERROR',
      'OS encryption is unavailable: cannot protect the draw seed',
    );
  },
  unseal(sealed) {
    if (sealed.startsWith('ss1:'))
      return Buffer.from(safeStorage.decryptString(Buffer.from(sealed.slice(4), 'base64')), 'hex');
    if (sealed.startsWith('demo-plain:') && current?.environment === 'demo')
      return Buffer.from(sealed.slice(11), 'hex');
    throw new DomainError('INTEGRITY_ERROR', 'cannot unseal the draw seed');
  },
};

// ---------------------------------------------------------------------------
// Native confirmation for privilege-sensitive mutations (QR-025)
// ---------------------------------------------------------------------------

function tr(key: string, vars: Record<string, string | number> = {}): string {
  let node: unknown = lang === 'en' ? en : es;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  const text = typeof node === 'string' ? node : key;
  return text.replace(/\{\{(\w+)\}\}/g, (token, k: string) =>
    Object.hasOwn(vars, k) ? String(vars[k]) : token,
  );
}

/** A string in the NOVA voice language (which may differ from the app language). */
function novaTr(voice: 'es' | 'en', key: string): string {
  const prev = lang;
  lang = voice;
  try {
    return tr(key);
  } finally {
    lang = prev;
  }
}

function confirmationText(method: IpcMethod, p: Record<string, unknown>): string {
  switch (method) {
    case 'earning.set':
      return tr('earning.confirm', {
        kind: tr(`earning.${String(p.kind)}`),
        state: tr(p.enabled ? 'earning.on' : 'earning.off'),
      });
    case 'coin.open':
      return tr('coin.confirm', {
        amount: Number(p.amount),
        kind: tr(`earning.${String(p.kind)}`),
      });
    case 'coin.cancel':
      return tr('coin.cancelConfirm');
    case 'twitch.configure':
      return tr('twitch.confirmConfig', {
        clientId: String(p.clientId),
        bot: String(p.botLogin),
      });
    case 'twitch.start':
    case 'twitch.disconnect':
      return tr(`twitch.confirm.${method === 'twitch.start' ? 'start' : 'disconnect'}`, {
        role: tr(`twitch.role.${String(p.role)}`),
      });
    case 'twitch.reset':
      return tr('twitch.confirm.reset');
    case 'app.setMode':
      return tr('confirm.setMode', {
        mode: tr(`status.mode.${p.mode === 'demo' ? 'demo' : 'production'}`),
      });
    case 'season.open':
      return tr('confirm.seasonOpen', {
        mode: tr('status.mode.' + getEnvironment(db())),
        name: getSeason(db(), Number(p.seasonId)).name,
      });
    case 'season.lock':
      return tr('confirm.seasonLock', {
        mode: tr('status.mode.' + getEnvironment(db())),
        name: getSeason(db(), Number(p.seasonId)).name,
      });
    case 'giveaway.cancelScheduled':
    case 'season.cancel':
      return tr(
        svc.walletCancellation(db(), Number(p.seasonId))
          ? 'confirm.walletCancel'
          : 'confirm.seasonCancel',
        {
          mode: tr('status.mode.' + getEnvironment(db())),
          name: getSeason(db(), Number(p.seasonId)).name,
          reason: String(p.reason),
        },
      );
    case 'qp.adjust':
      return tr('confirm.qpAdjust', {
        amount: Number(p.amount),
        kind: String(p.kind),
        userId: Number(p.userId),
        reason: String(p.reason),
      });
    case 'balances.set':
      return tr('confirm.balanceSet', {
        target: Number(p.target),
        kind: String(p.kind),
        userId: Number(p.userId),
        reason: String(p.reason),
      });
    case 'wallet.adjust':
      return tr('confirm.walletAdjust', {
        mode: tr('status.mode.' + String(p.mode)),
        amount: Number(p.amount),
        userId: Number(p.userId),
        reason: String(p.reason),
      });
    case 'tickets.adjust':
      return tr('confirm.ticketsAdjust', {
        amount: Number(p.amount),
        userId: Number(p.userId),
        reason: String(p.reason),
      });
    case 'demo.reset':
      return tr('confirm.demoReset');
    case 'overlay.rotateToken':
      return tr('confirm.overlayRotate');
    case 'demo.quickSeason':
      return tr('confirm.demoQuickSeason');
    case 'giveaway.precommit':
      return tr('confirm.giveawayPrecommit');
    case 'giveaway.confirmPublications':
      return tr('confirm.giveawayPublications', {
        manifest: String(p.manifestUrl),
        snapshot: String(p.snapshotUrl),
      });
    case 'giveaway.finalize':
      return tr('confirm.giveawayFinalize', {
        mode: tr('status.mode.' + getEnvironment(db())),
        name: getSeason(db(), Number(p.seasonId)).name,
      });
    case 'giveaway.revealWinner':
      return tr('confirm.giveawayRevealWinner', {
        mode: tr('status.mode.' + getEnvironment(db())),
        name: getSeason(db(), Number(p.seasonId)).name,
      });
    case 'giveaway.prize':
      return prizeConfirmation(
        svc.giveawayStatus(db(), Date.now(), Number(p.seasonId)),
        p as IpcRequest<'giveaway.prize'>,
        tr,
      );
    case 'giveaway.cancelForFailure':
      return tr('confirm.giveawayCancelFailure', {
        mode: tr('status.mode.' + getEnvironment(db())),
        name: getSeason(db(), Number(p.seasonId)).name,
        note: String(p.note),
      });
    case 'giveaway.openSimple': {
      const tz = getActiveConfig(db(), Date.now()).timezone;
      const now = Date.now();
      const opening = p.openingLocal ? parseLocal(String(p.openingLocal), 'opening', tz) : now;
      const cutoff = parseLocal(String(p.cutoffLocal), 'cutoff', tz);
      const draw = parseLocal(String(p.drawLocal), 'draw', tz);
      simple.validateDates(now, opening <= now + 60_000 ? now : opening, cutoff, draw);
      const prize = p.prize as { name: string };
      const question = tr('confirm.giveawayOpenSimple', {
        name: String(p.name),
        prize: prize.name,
        opening: opening <= now + 60_000 ? tr('giveawaySimple.now') : formatWhen(opening, tz),
        cutoff: formatWhen(cutoff, tz),
        draw: formatWhen(draw, tz),
        mode: tr(`status.mode.${current?.environment === 'demo' ? 'demo' : 'production'}`),
      });
      if (current?.environment === 'demo') return question + '\n\n' + tr('gw.demoBanner');
      return question + '\n\n' + tr('gw.launchCheck.production');
    }
    case 'giveaway.closeEntries': {
      const r = simple.roster(db(), Number(p.seasonId), Date.now());
      return tr('confirm.giveawayCloseEntries', {
        mode: tr('status.mode.' + getEnvironment(db())),
        name: getSeason(db(), Number(p.seasonId)).name,
        count: r.participants,
        tickets: r.totalDrawTickets,
      });
    }
    case 'giveaway.launch': {
      const id = Number(p.seasonId);
      const roster = simple.roster(db(), id, Date.now());
      return tr('confirm.giveawayLaunch', {
        mode: tr('status.mode.' + getEnvironment(db())),
        name: getSeason(db(), id).name,
        id,
        count: roster.participants,
        tickets: roster.totalDrawTickets,
        banner: tr(p.hideBanner ? 'confirm.hideBanner' : 'confirm.keepBanner'),
      });
    }
    case 'quiz.reward': {
      // Re-review L1: the dialog names the EXACT session that will be rewarded.
      const e = quiz.rewardExpectation(db(), String(p.id), appNow());
      pendingQuizReward = e;
      return tr(walletEnabled(db()) ? 'quiz.confirmWalletReward' : 'quiz.confirmReward', {
        first: e.podium[0]?.name ?? '—',
        second: e.podium[1]?.name ?? '—',
        third: e.podium[2]?.name ?? '—',
        a: e.tickets.first,
        b: e.tickets.second,
        c: e.tickets.third,
      });
    }
    case 'quiz.abandon':
      return tr('quiz.confirmAbandon', { reason: String(p.reason) });
    case 'quiz.confirmResults': {
      const prev = quizResultsIntent?.preview;
      return tr(walletEnabled(db()) ? 'quiz.confirmWalletImport' : 'quiz.confirmImport', {
        quizId: prev?.quizId ?? '—',
        rows: (prev?.rows ?? [])
          .filter((r) => r.position <= 3)
          .map((r) => `${r.position}. ${r.username} (+${r.tickets})`)
          .join(' · '),
      });
    }
    default:
      return tr('confirm.title');
  }
}

async function confirmInMain(method: IpcMethod, payload: Record<string, unknown>): Promise<void> {
  await confirmMessage(confirmationText(method, payload));
}

const MAX_LISTED_CHANGES = 15;

/** Native before → after confirmation for reward rules, built from the main-process plan. */
async function confirmRules(plan: svc.RulesChangePlan): Promise<void> {
  const lines = [tr('confirm.rules.header', { version: plan.baseVersion + 1 }), ''];
  for (const c of plan.changes.slice(0, MAX_LISTED_CHANGES)) {
    lines.push(`• ${c.path}: ${c.before} → ${c.after}`);
  }
  if (plan.changes.length > MAX_LISTED_CHANGES) {
    lines.push(tr('confirm.rules.more', { count: plan.changes.length - MAX_LISTED_CHANGES }));
  }
  if (plan.affectsOdds) {
    lines.push(
      '',
      plan.openSeason
        ? tr('confirm.rules.odds', { season: plan.openSeason.name })
        : tr('confirm.rules.oddsNoSeason'),
    );
  }
  if (plan.enablesPaidAdvantage) lines.push('', tr('confirm.rules.paid'));
  await confirmMessage(lines.join('\n'));
}

async function confirmMessage(message: string): Promise<void> {
  if (!mainWindow) throw new DomainError('INVALID_ARGUMENT', 'no window');
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: tr('confirm.title'),
    message,
    buttons: [tr('confirm.cancel'), tr('confirm.ok')],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (response !== 1) throw new DomainError('CANCELLED', 'cancelled by the owner');
}

// ---------------------------------------------------------------------------
// IPC: single validated, authorized and serialized entry point
// ---------------------------------------------------------------------------

type Handler = (payload: never) => unknown | Promise<unknown>;

const handlers: { [M in IpcMethod]: Handler } = {
  'backup.history': async () => {
    if (!current) throw new DomainError('INVALID_ARGUMENT', 'Database not open');
    return {
      enabled: getSetting<boolean>(db(), 'backup_daily_enabled') === true,
      retentionDays: BACKUP_RETENTION_DAYS,
      mode: current.environment,
      rows: await listScheduledBackups(join(dataDir, 'backups', 'scheduled'), current.environment),
      error: backupErrors[current.environment] ?? null,
    };
  },
  'backup.schedule': (p: { enabled: boolean }) => {
    setSetting(db(), 'backup_daily_enabled', p.enabled, Date.now());
    if (p.enabled) void tickScheduledBackup();
    return { enabled: p.enabled };
  },
  'backup.maskViewer': async (p: { twitchUserId: string }) => {
    assertDemo(db());
    await confirmMessage(tr('backup.confirmMaskViewer', { id: p.twitchUserId }));
    const alias = pseudonymizeDemoViewer(db(), p.twitchUserId, Date.now());
    pushLeaderboard(true);
    return { alias };
  },
  'backup.exportViewer': async (p: { twitchUserId: string }) => {
    const mode = current?.environment;
    if (!mode) throw new DomainError('INVALID_ARGUMENT', 'Database not open');
    await confirmMessage(tr('backup.confirmViewerExport', { id: p.twitchUserId }));
    const opts: Electron.SaveDialogOptions = {
      title: tr('backup.exportViewer'),
      defaultPath: `quantum-play-${mode}-viewer-${Date.now()}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts);
    if (result.canceled || !result.filePath) return { saved: false };
    writeFileSync(result.filePath, exportViewerData(db(), p.twitchUserId), { flag: 'wx' });
    writeAudit(db(), {
      action: 'privacy.viewer_exported',
      actor: ADMIN,
      payload: { scope: 'structured_viewer_data' },
      at: Date.now(),
    });
    return { saved: true };
  },
  'backup.export': async (p: { kind: ExportKind; format: ExportFormat }) => {
    const mode = current?.environment;
    if (!mode) throw new DomainError('INVALID_ARGUMENT', 'Database not open');
    await confirmMessage(tr('backup.confirmExport'));
    const opts: Electron.SaveDialogOptions = {
      title: tr('backup.export'),
      defaultPath: `quantum-play-${mode}-${p.kind}-${Date.now()}.${p.format}`,
      filters: [{ name: p.format.toUpperCase(), extensions: [p.format] }],
    };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts);
    if (result.canceled || !result.filePath) return { saved: false };
    writeFileSync(result.filePath, exportReport(db(), p.kind, p.format), { flag: 'wx' });
    return { saved: true };
  },
  'backup.create': async () => {
    const mode = current?.environment;
    if (!mode) throw new DomainError('INVALID_ARGUMENT', 'Database not open');
    const opts: Electron.SaveDialogOptions = {
      title: tr('backup.create'),
      defaultPath: `quantum-play-${mode}-${Date.now()}.sqlite`,
      filters: [{ name: 'SQLite', extensions: ['sqlite'] }],
    };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts);
    if (result.canceled || !result.filePath) return { cancelled: true };
    const info = await createBackup(db(), result.filePath, mode);
    return { cancelled: false, ...info };
  },
  'backup.inspect': async () => {
    const mode = current?.environment;
    if (!mode) throw new DomainError('INVALID_ARGUMENT', 'Database not open');
    const opts: Electron.OpenDialogOptions = {
      title: tr('backup.inspect'),
      properties: ['openFile'],
      filters: [{ name: 'SQLite', extensions: ['sqlite'] }],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    const filename = result.filePaths[0];
    if (result.canceled || !filename) return { cancelled: true };
    const info = await inspectBackup(filename, mode);
    return { cancelled: false, ...info };
  },
  'backup.restoreDemo': async () => {
    if (current?.environment !== 'demo') throw new DomainError('DEMO_ONLY', 'demo only');
    const opts: Electron.OpenDialogOptions = {
      title: tr('backup.restore'),
      properties: ['openFile'],
      filters: [{ name: 'SQLite', extensions: ['sqlite'] }],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    const filename = result.filePaths[0];
    if (result.canceled || !filename) return { cancelled: true };
    const staged = join(dataDir, '.restore-' + randomUUID() + '.sqlite');
    const safety = join(dataDir, 'backups', 'demo-before-restore-' + randomUUID() + '.sqlite');
    let replaced = false;
    try {
      const info = await stageDemoRestore(filename, staged);
      await confirmMessage(tr('backup.confirmRestore', { hash: info.sha256 }));
      await createBackup(db(), safety, 'demo');
      audioFeed.reset();
      overlayRuntime?.hub.unload();
      overlayRuntime?.coin.update(null);
      overlayRuntime?.banner.update(null);
      overlayRuntime?.quiz.update(null);
      overlayRuntime?.leaderboard.update(null);
      overlayRuntime?.subalerts.update(null);
      current.close();
      current = null;
      try {
        await replaceClosedDemo(staged, dbFile('demo'), safety, info.sha256);
        replaced = true;
        await openMode('demo');
        writeAudit(db(), {
          action: 'backup.demo_restored',
          actor: ADMIN,
          payload: { sha256: info.sha256 },
          at: Date.now(),
        });
      } catch (error) {
        const reopened = current as OpenedDatabase | null;
        reopened?.close();
        current = null;
        if (replaced) {
          for (const suffix of ['-wal', '-shm']) await rm(dbFile('demo') + suffix, { force: true });
          await copyFile(safety, dbFile('demo'));
        }
        await openMode('demo');
        throw error;
      }
      return { cancelled: false, ...info };
    } finally {
      await rm(staged, { force: true });
    }
  },
  'audio.frame': () => {
    const now = appNow();
    const q = current ? quiz.currentQuiz(current.db, now) : null;
    const race = overlayRuntime?.hub.current;
    const subEvents =
      current && alertFeed.db === current
        ? subs.subAlertAudioEvents(alertFeed.alerts, alertFeed.generation, now)
        : [];
    const frame = audioFeed.sample(
      overlayRuntime?.coin.current() ?? null,
      overlayRuntime?.banner.current() ?? null,
      race?.id ?? null,
      race?.status === 'playing',
      [...(q ? quiz.quizAudioEvents(q, now) : []), ...subEvents],
      q?.session.status === 'lobby'
        ? ['quiz.welcome']
        : q?.game.phase === 'QUESTION'
          ? ['quiz.question']
          : [],
      now,
    );
    return { ...frame, novaSpeaking: novaRuntime?.audioSpeaking() ?? false };
  },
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
  'app.setLanguage': (p: { lang: 'es' | 'en' }) => {
    lang = p.lang;
    return { lang };
  },
  'dashboard.get': () => svc.getDashboard(db(), Date.now()),
  'earning.get': () => getEarningControls(db()),
  'earning.set': (p: { kind: 'qp' | 'tickets'; enabled: boolean }) =>
    db().transaction((tx) => {
      const t = tx as unknown as Db;
      const at = Date.now();
      const next = setEarningControl(t, p.kind, p.enabled, 'owner', at);
      if (!p.enabled && walletEnabled(t)) {
        const round = coinInfo(t);
        if (round?.state === 'open' && round.kind === p.kind) cancelCoin(t, round.id, at, 'paused');
      }
      return next;
    }),
  'coin.info': () => coinInfo(db()),
  'coin.open': (p: { kind: 'qp' | 'tickets'; amount: number; seconds: number }) => {
    // Coin clock review: also on the monotonic clock (a forward PC-clock jump
    // cannot cut the previous presentation short).
    if (appNow() < coinPresentingUntil) {
      throw new DomainError('COIN_PRESENTING', 'previous coin presentation still on screen');
    }
    // Coin economic clock (QR-051 review): the round runs on the app's monotonic
    // clock, so a PC-clock jump during voting neither shortens nor stretches it.
    const round = openCoin(db(), p.kind, p.amount, p.seconds, appNow());
    chatBot.announce(coinAnnouncement(round, 'open'));
    pushCoinOverlay();
    return round;
  },
  'coin.demoVotes': (p: { id: string; heads: number; tails: number }) => {
    const round = demoCoinVotes(db(), p.id, p.heads, p.tails, appNow());
    pushCoinOverlay();
    return round;
  },
  'coin.cancel': (p: { id: string }) => {
    const round = cancelCoin(db(), p.id, appNow());
    markCoinEnded(round);
    chatBot.announce(coinAnnouncement(round, 'end'));
    pushCoinOverlay();
    return round;
  },
  // ---- QR-027 / QR-028: STAR CITIZEN QUIZ! ----
  'quiz.state': () => quizState(),
  'quiz.importBank': async () => {
    const opts: Electron.OpenDialogOptions = {
      title: tr('quiz.bankDialog'),
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return { cancelled: true as const };
    const path = res.filePaths[0];
    if (statSync(path).size > 5 * 1024 * 1024) {
      throw new DomainError('INVALID_ARGUMENT', 'the bank file is too large');
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      throw new DomainError('INVALID_ARGUMENT', 'the file is not valid JSON');
    }
    return { cancelled: false as const, result: quiz.importQuizBank(db(), raw, ADMIN, appNow()) };
  },
  'quiz.create': () => {
    const q = quiz.createQuiz(db(), ADMIN, appNow());
    chatBot.announce(tr('quiz.chatOpen'));
    pushQuizOverlay();
    return quiz.quizView(q);
  },
  'quiz.next': (p: { id: string }) => {
    const q = quiz.nextQuestion(db(), p.id, ADMIN, appNow());
    pushQuizOverlay();
    return quiz.quizView(q);
  },
  'quiz.close': (p: { id: string }) => {
    quiz.closeQuizQuestion(db(), p.id, ADMIN, appNow());
    pushQuizOverlay();
    return quizState();
  },
  'quiz.void': (p: { id: string; reason: string }) => {
    quiz.voidQuizQuestion(db(), p.id, ADMIN, p.reason, appNow());
    pushQuizOverlay();
    return quizState();
  },
  'quiz.abandon': (p: { id: string; reason: string }) => {
    quiz.abandonQuiz(db(), p.id, ADMIN, p.reason, appNow());
    pushQuizOverlay();
    return quizState();
  },
  'quiz.reward': (p: { id: string }) => {
    const expected = pendingQuizReward;
    pendingQuizReward = null;
    if (!expected || expected.id !== p.id) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'confirm the reward again');
    }
    const r = quiz.rewardQuiz(db(), p.id, ADMIN, appNow(), expected);
    const q = quiz.loadQuiz(db(), p.id);
    const podium = quiz.quizView(q).podium;
    if (r.status === 'applied' && podium.length > 0) {
      chatBot.announce(
        tr('quiz.chatPodium', {
          podium: podium.map((x) => `${x.position}. ${x.name}`).join(' · '),
        }),
      );
    }
    pushQuizOverlay();
    return { status: r.status, awarded: r.awarded };
  },
  // Demo only: fill the lobby and answer for simulated pilots (no Twitch needed).
  'quiz.demoPlayers': (p: { id: string; count: number }) => {
    assertDemo(db());
    const now = appNow();
    const q = quiz.loadQuiz(db(), p.id);
    const start = q.game.players.size;
    for (let i = 0; i < p.count; i++) {
      const n = start + i + 1;
      const v = upsertViewer(
        db(),
        {
          twitchUserId: String(990_000 + n),
          login: `demo_pilot${n}`,
          displayName: `DemoPilot${n}`,
        },
        now,
      );
      quiz.joinQuiz(
        db(),
        p.id,
        { userId: v.id, displayName: v.displayName, isSubscriber: n % 4 === 0 },
        now,
      );
    }
    pushQuizOverlay();
    return quizState();
  },
  'quiz.demoAnswers': (p: { id: string; correctPercent: number }) => {
    assertDemo(db());
    const now = appNow();
    const q = quiz.loadQuiz(db(), p.id);
    const c = q.game.current;
    if (q.game.phase !== 'QUESTION' || !c) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'no open question');
    }
    const wrong = (['A', 'B', 'C', 'D'] as const).filter((l) => l !== c.correctLabel);
    let i = 0;
    for (const pl of q.game.alivePlayers()) {
      if (c.answers.has(pl.userId)) continue;
      const right = randomInt(0, 100) < p.correctPercent;
      quiz.answerQuiz(db(), p.id, pl.userId, right ? c.correctLabel : wrong[i++ % 3]!, now);
    }
    pushQuizOverlay();
    return quizState();
  },
  'quiz.importResults': async (p: {
    kind: 'json' | 'csv';
    quizId?: string;
    completedLocal?: string;
  }) => {
    const opts: Electron.OpenDialogOptions = {
      title: tr('quiz.resultsDialog'),
      properties: ['openFile'],
      filters: [{ name: p.kind.toUpperCase(), extensions: [p.kind] }],
    };
    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return null;
    if (statSync(res.filePaths[0]).size > 1024 * 1024) {
      throw new DomainError('INVALID_ARGUMENT', 'the results file is too large');
    }
    const text = readFileSync(res.filePaths[0], 'utf8');
    const tz = getActiveConfig(db(), appNow()).timezone;
    quizResultsIntent = null;
    quizResultsIntent = quiz.prepareQuizResults(
      db(),
      text,
      p.kind,
      p.kind === 'csv'
        ? {
            quizId: String(p.quizId ?? ''),
            completedAt: p.completedLocal ? parseLocal(p.completedLocal, 'completed', tz) : NaN,
          }
        : undefined,
      appNow(),
    );
    return quizResultsIntent.preview;
  },
  'quiz.confirmResults': () => {
    // Review Q2: the intent is main-owned; the renderer only says "confirm".
    const intent = quizResultsIntent;
    if (!intent) throw new DomainError('INVALID_ARGUMENT', 'import a results file first');
    quizResultsIntent = null;
    const r = quiz.confirmQuizResults(db(), intent, ADMIN, appNow());
    return { status: r.status, awarded: r.awarded };
  },
  'subs.overview': (p: { limit: number }) => subs.subOverview(db(), appNow(), p.limit),
  'subs.simulate': (p: subs.SimulateInput) => {
    const r = subs.simulateSubEvent(db(), p, appNow());
    pushSubAlerts();
    return r;
  },
  'twitch.info': () => twitch.info(),
  'twitch.configure': (p: TwitchConfigDto) => twitch.configure(p),
  'twitch.start': (p: { role: Role }) => twitch.start(p.role),
  'twitch.activate': (p: { role: Role }) => twitch.openActivation(p.role),
  'twitch.cancel': (p: { role: Role }) => twitch.cancel(p.role),
  'twitch.disconnect': (p: { role: Role }) => twitch.disconnect(p.role),
  'twitch.reset': () => twitch.reset(),
  'viewers.list': (p: { search: string; limit: number; offset: number }) =>
    svc.listViewers(db(), p.search, p.limit, p.offset),
  'qp.adjust': (p: {
    userId: number;
    kind: 'giveaway' | 'loyalty' | 'unified';
    amount: number;
    reason: string;
  }) => svc.manualQpAdjust(db(), p, Date.now()),
  'qp.recent': (p: { limit: number }) => svc.recentQp(db(), p.limit),
  'season.current': () => svc.getCurrentSeason(db()),
  'season.createMonthly': (p: { prizeSummary?: string }) =>
    svc.createMonthly(db(), p.prizeSummary, Date.now()),
  'season.open': (p: { seasonId: number }) => svc.seasonOps.open(db(), p.seasonId, Date.now()),
  'season.lock': (p: { seasonId: number }) => {
    const season = svc.seasonOps.lock(db(), p.seasonId, Date.now());
    if (simple.getSimple(db(), p.seasonId)) {
      pushBanner();
      void runAutopilot();
    }
    return season;
  },
  'season.cancel': (p: { seasonId: number; reason: string }) => {
    const result = svc.seasonOps.cancel(db(), vault, p.seasonId, p.reason, Date.now());
    pushBanner();
    return result;
  },
  'giveaway.revealWinner': (p: { seasonId: number }) =>
    svc.giveawayOps.revealWinner(db(), p.seasonId, Date.now()),
  'giveaway.prize': (p: Parameters<typeof svc.giveawayOps.prize>[1]) =>
    svc.giveawayOps.prize(db(), p, Date.now()),
  'giveaway.cancelForFailure': (p: { seasonId: number; note: string }) => {
    const result = svc.giveawayOps.cancelForFailure(db(), vault, p.seasonId, p.note, Date.now());
    pushBanner();
    return result;
  },
  // ---- QR-043 simplified giveaway
  'giveaway.simple': () => simpleView(),
  'giveaway.pickImage': (p: { purpose: 'image' | 'logo' }) => importPrizeImage(p.purpose),
  'giveaway.image': (p: { id: string }) => ({ dataUrl: imageDataUrl(p.id) }),
  'giveaway.openSimple': (p: {
    name: string;
    prize: simple.SimplePrize;
    openingLocal: string;
    cutoffLocal: string;
    drawLocal: string;
    template: simple.SimpleRecord['template'];
    display: simple.SimpleRecord['display'];
    imageId: string | null;
    logoId: string | null;
  }) => {
    const d = db();
    const now = Date.now();
    const tz = getActiveConfig(d, now).timezone;
    simple.openSimpleGiveaway(
      d,
      vault,
      {
        name: p.name,
        prize: p.prize,
        opensAt: p.openingLocal ? parseLocal(p.openingLocal, 'opening', tz) : now,
        cutoffAt: parseLocal(p.cutoffLocal, 'cutoff', tz),
        drawAt: parseLocal(p.drawLocal, 'draw', tz),
        template: p.template,
        display: p.display,
        image: managedImage(p.imageId),
        logo: managedImage(p.logoId),
      },
      now,
    );
    pushBanner();
    void runAutopilot(); // publish right away
    return simpleView();
  },
  'giveaway.reschedule': async (p: IpcRequest<'giveaway.reschedule'>) => {
    if (current?.environment !== p.mode) throw new DomainError('CONFLICT', 'mode changed');
    const d = db();
    svc.assertGiveawayTarget(d, 'giveaway.reschedule', p, Date.now(), null);
    const season = getSeason(d, p.seasonId);
    const tz = season.timezone;
    const dates = {
      opensAt: parseLocal(p.openingLocal, 'opening', tz),
      cutoffAt: parseLocal(p.cutoffLocal, 'cutoff', tz),
      drawAt: parseLocal(p.drawLocal, 'draw', tz),
    };
    simple.validateDates(Date.now(), dates.opensAt, dates.cutoffAt, dates.drawAt);
    return drawScheduler.confirm(
      () =>
        confirmMessage(
          tr('gw.schedule.confirmDates', {
            id: p.seasonId,
            opening: formatWhen(dates.opensAt, tz),
            cutoff: formatWhen(dates.cutoffAt, tz),
            draw: formatWhen(dates.drawAt, tz),
            reason: p.reason,
          }),
        ),
      () => {
        if (current?.environment !== p.mode) throw new DomainError('CONFLICT', 'mode changed');
        if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
        svc.assertGiveawayTarget(d, 'giveaway.reschedule', p, Date.now(), null);
        if (getSeason(d, p.seasonId).state !== season.state)
          throw new DomainError('CONFLICT', 'draw state changed');
        const at = Date.now();
        if (getSeason(d, p.seasonId).state === 'DRAFT') {
          simple.rescheduleScheduled(d, p.seasonId, dates, p.reason, at);
        } else {
          simple.cancelOrPostponeActive(d, vault, p.seasonId, p.reason, dates, at);
        }
        pushBanner();
        return simpleView();
      },
    );
  },
  'giveaway.control': async (p: IpcRequest<'giveaway.control'>) => {
    const d = db();
    svc.assertGiveawayTarget(d, 'giveaway.control', p, Date.now(), null);
    if (
      current?.environment !== p.mode ||
      (p.action !== 'archive' && drawScheduler.busy(d, p.seasonId))
    )
      throw new DomainError('CONFLICT', 'giveaway context changed');
    return drawScheduler.confirm(
      () =>
        confirmMessage(
          tr('gw.control.confirm', {
            action: tr('gw.control.' + p.action),
            id: p.seasonId,
            reason: p.reason,
            mode: p.mode,
          }),
        ),
      () => {
        if (
          db() !== d ||
          current?.environment !== p.mode ||
          (p.action !== 'archive' && drawScheduler.busy(d, p.seasonId))
        )
          throw new DomainError('CONFLICT', 'giveaway context changed');
        svc.assertGiveawayTarget(d, 'giveaway.control', p, Date.now(), null);
        if (p.action === 'archive')
          simple.archiveCancelledGiveaway(d, p.seasonId, p.reason, Date.now());
        else
          simple.setGiveawayLaunchPaused(d, p.seasonId, p.action === 'pause', p.reason, Date.now());
        pushBanner();
        return simpleView();
      },
    );
  },
  'giveaway.cancelScheduled': (p: IpcRequest<'giveaway.cancelScheduled'>) => {
    svc.seasonOps.cancel(db(), vault, p.seasonId, p.reason, Date.now());
    pushBanner();
    return simpleView();
  },
  'giveaway.banner': (p: {
    seasonId: number;
    template?: simple.SimpleRecord['template'];
    visible?: boolean;
    display?: simple.SimpleRecord['display'];
    logoId?: string | null;
  }) => {
    simple.updateBanner(
      db(),
      p.seasonId,
      {
        ...(p.template ? { template: p.template } : {}),
        ...(p.visible !== undefined ? { visible: p.visible } : {}),
        ...(p.display ? { display: p.display } : {}),
        ...(p.logoId !== undefined ? { logo: managedImage(p.logoId) } : {}),
      },
      Date.now(),
    );
    pushBanner();
    return simpleView();
  },
  'giveaway.templates': () => simple.listTemplates(db()),
  'giveaway.saveTemplate': (p: {
    id?: string;
    name: string;
    template: simple.SimpleRecord['template'];
  }) => simple.saveTemplate(db(), p, Date.now()),
  'giveaway.deleteTemplate': (p: { id: string }) => simple.deleteTemplate(db(), p.id, Date.now()),
  'giveaway.roster': (p: { seasonId: number }) => simple.roster(db(), p.seasonId, Date.now()),
  'giveaway.exportRoster': async (p: { seasonId: number; format: 'csv' | 'json' }) => {
    const d = db();
    const r = simple.roster(d, p.seasonId, Date.now());
    const body =
      p.format === 'csv'
        ? '\ufeff' + simple.rosterCsv(r)
        : JSON.stringify(simple.rosterJson(d, r), null, 2) + '\n';
    const opts: Electron.SaveDialogOptions = {
      title: tr('giveawaySimple.exportRoster'),
      defaultPath: `participantes-${p.seasonId}.${p.format}`,
      filters: [{ name: p.format.toUpperCase(), extensions: [p.format] }],
    };
    const res = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { saved: false };
    writeFileSync(res.filePath, body, 'utf8');
    return { saved: true };
  },
  'giveaway.exportBanner': (p: { variant: 'overlay' | 'poster' }) => exportBannerPng(p.variant),
  // Review D3: the public cancellation record of one draw (no private note).
  'giveaway.exportCancellation': async (p: { seasonId: number }) => {
    const rec = listCancellations(db()).find((c) => c.seasonId === p.seasonId);
    if (!rec) throw new DomainError('NOT_FOUND', 'no cancellation record for this season');
    const body = JSON.stringify(JSON.parse(rec.recordJson), null, 2) + '\n';
    const opts: Electron.SaveDialogOptions = {
      title: tr('gw.history.exportCancelTitle'),
      defaultPath: `cancelacion-${rec.drawId}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const res = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { saved: false };
    writeFileSync(res.filePath, body, 'utf8');
    return { saved: true };
  },
  'giveaway.closeEntries': (p: { seasonId: number }) => {
    if (simple.latestSimpleSeasonId(db()) !== p.seasonId) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'not the current giveaway');
    }
    simple.closeEntries(db(), p.seasonId, Date.now());
    pushBanner();
    void runAutopilot(); // publish the frozen list and get ready
    return simpleView();
  },
  'giveaway.history': () => ({ rows: simple.history(db(), Date.now()) }),
  'giveaway.calendar': (p: { year: number; month: number }) => {
    const tz = getActiveConfig(db(), Date.now()).timezone;
    const from = zonedTimeToUtc(p.year, p.month, 1, 0, 0, tz);
    const next = p.month === 12 ? [p.year + 1, 1] : [p.year, p.month + 1];
    const to = zonedTimeToUtc(next[0]!, next[1]!, 1, 0, 0, tz);
    return { timezone: tz, events: simple.calendar(db(), from, to) };
  },
  'giveaway.launch': (p: IpcRequest<'giveaway.launch'>) => {
    const d = db();
    const channel = pinLaunch();
    const assertAvailable = () => {
      svc.assertGiveawayTarget(d, 'giveaway.launch', p, Date.now(), channel());
      if (raceInUse(overlayRuntime?.hub.current ?? null))
        throw new DomainError('RACE_NOT_READY', 'another race is still in progress');
    };
    assertAvailable();
    return drawScheduler.start(
      d,
      p.seasonId,
      () => svc.prepareFinalization(d, vault, p.seasonId, Date.now, channel),
      async (commit) => {
        channel(); // Refuse a stale database before reading its season.
        if (getSeason(d, p.seasonId).state === 'CANCELLED')
          throw new DomainError('CANCELLED', 'giveaway cancelled');
        // A recreational race may have started during the wait. Leave it intact.
        assertAvailable();
        commit();
        if (p.hideBanner) simple.updateBanner(d, p.seasonId, { visible: false }, Date.now());
        pushBanner();
        await (handlers['race.load'] as (r: svc.RaceLoadRequest) => unknown)({
          kind: 'official',
          durationMs: 100_000,
          seasonId: p.seasonId,
        });
        await (handlers['race.control'] as (r: { action: 'play' }) => Promise<unknown>)({
          action: 'play',
        });
        return simpleView();
      },
    );
  },
  'tickets.standings': (p: { seasonId?: number }) => svc.getStandings(db(), p.seasonId),
  'balances.set': (p: Parameters<typeof svc.setFreeBalance>[1]) =>
    svc.setFreeBalance(db(), p, Date.now()),
  'wallet.status': () => ({ active: productionWalletSince(db()) !== null }),
  'wallet.previewTransition': () => previewWalletTransition(db(), Date.now()),
  'wallet.activateProduction': async (p: { digest: string }) => {
    const d = db();
    const preview = previewWalletTransition(d, Date.now());
    if (preview.state !== 'ready' || preview.digest !== p.digest)
      throw new DomainError('CONFLICT', 'wallet preview changed');
    await confirmMessage(
      tr('walletTransition.confirm', {
        tickets: preview.tickets,
        viewers: preview.viewers,
        rate: preview.rate,
      }) +
        (getActiveConfig(d, Date.now()).tickets.unifiedQp ? '' : '\n\n' + tr('confirm.rules.paid')),
    );
    if (d !== db()) throw new DomainError('CONFLICT', 'database changed');
    const result = await activateProductionWallet(d, join(dataDir, 'backups'), p.digest);
    quizResultsIntent = null;
    pendingQuizReward = null;
    return result;
  },
  'economy.enablePermanentQp': async () => {
    const d = db();
    assertDemo(d);
    await confirmMessage(tr('walletRecovery.confirmUnify'));
    if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
    return svc.enablePermanentQp(d, Date.now());
  },
  'wallet.redemptionView': () => svc.walletRedemptionView(db(), Date.now()),
  'wallet.redeem': async (p: Parameters<typeof svc.manualWalletRedeem>[1]) => {
    const d = db();
    assertWalletEnabled(d);
    if (p.mode !== getEnvironment(d)) throw new DomainError('CONFLICT', 'database changed');
    await confirmMessage(
      tr('walletRedeem.confirm', {
        mode: tr('status.mode.' + p.mode),
        userId: p.userId,
        tickets: p.count,
        qp: p.count * p.rate,
      }),
    );
    if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
    return svc.manualWalletRedeem(d, p, Date.now());
  },
  'wallet.recoveryPreview': () => svc.walletRecoveryPreview(db()),
  'wallet.legacyGiveaways': () => svc.legacyGiveawayMigrationView(db()),
  'wallet.migrateLegacy': async (p: { seasonId: number; reason: string }) => {
    const d = db();
    assertDemo(d);
    const season = getSeason(d, p.seasonId);
    await confirmMessage(
      tr('walletRecovery.confirmLegacy', {
        name: season.name,
        seasonId: p.seasonId,
        reason: p.reason,
      }),
    );
    if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
    return svc.migrateUncommittedGiveaway(d, p.seasonId, p.reason, Date.now());
  },
  'wallet.recoveryApply': async (p: {
    seasonId: number;
    expectedTickets: number;
    expectedDigest: string;
  }) => {
    const d = db();
    assertDemo(d);
    await confirmMessage(
      tr('walletRecovery.confirm', { seasonId: p.seasonId, tickets: p.expectedTickets }),
    );
    if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
    return svc.applyWalletRecovery(d, p.seasonId, p.expectedTickets, p.expectedDigest, Date.now());
  },
  'wallet.participationView': (p: { seasonId: number }) =>
    svc.walletParticipationView(db(), p.seasonId),
  'wallet.participationMove': async (p: Parameters<typeof svc.manualWalletParticipation>[1]) => {
    const d = db();
    assertWalletEnabled(d);
    if (p.mode !== getEnvironment(d)) throw new DomainError('CONFLICT', 'database changed');
    return drawScheduler.confirm(
      () =>
        confirmMessage(
          tr('walletParticipation.confirmMove', {
            mode: tr('status.mode.' + p.mode),
            userId: p.userId,
            seasonId: p.seasonId,
            count: p.count,
            direction: tr('walletParticipation.' + p.direction),
          }),
        ),
      () => {
        if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
        return svc.manualWalletParticipation(d, p, Date.now());
      },
    );
  },
  'wallet.participationControl': async (p: {
    seasonId: number;
    paused: boolean;
    mode: DataEnvironment;
  }) => {
    const d = db();
    assertWalletEnabled(d);
    if (p.mode !== getEnvironment(d)) throw new DomainError('CONFLICT', 'database changed');
    return drawScheduler.confirm(
      () =>
        confirmMessage(
          tr('walletParticipation.confirmResume', {
            mode: tr('status.mode.' + p.mode),
            seasonId: p.seasonId,
          }),
        ),
      () => {
        if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
        return svc.controlWalletParticipation(d, p.seasonId, p.paused, Date.now());
      },
    );
  },
  'wallet.adjust': (p: Parameters<typeof svc.manualWalletAdjust>[1]) =>
    svc.manualWalletAdjust(db(), p, Date.now()),
  'tickets.adjust': (p: { userId: number; amount: number; reason: string }) =>
    svc.manualTicketAdjust(db(), p, Date.now()),
  'balances.reset': async (p: Parameters<typeof svc.resetViewerBalances>[1]) => {
    if (current?.environment !== p.mode) throw new DomainError('CONFLICT', 'mode changed');
    const d = db();
    await confirmMessage(
      tr('balanceReset.confirm', {
        target:
          p.userId === undefined ? tr('balanceReset.all') : String(p.twitchUserId ?? p.userId),
        mode: p.mode,
        currency: [
          ...(p.qp !== false ? [tr('balanceReset.qp')] : []),
          ...(p.tickets ? [tr('balanceReset.includeTickets')] : []),
          ...(p.wallet ? [tr('balanceReset.wallet')] : []),
        ].join(' + '),
        reason: p.reason,
      }),
    );
    if (current?.environment !== p.mode || db() !== d)
      throw new DomainError('CONFLICT', 'database changed');
    return svc.resetViewerBalances(d, p, Date.now());
  },
  'blacklist.get': () => ({ mode: current!.environment, rows: listBlockedViewers(db()) }),
  'blacklist.set': async (p: {
    login: string;
    twitchUserId?: string;
    blocked: boolean;
    mode: DataEnvironment;
  }) => {
    if (current?.environment !== p.mode) throw new DomainError('CONFLICT', 'mode changed');
    await confirmMessage(
      tr(p.blocked ? 'blacklist.confirmBlock' : 'blacklist.confirmUnblock', { login: p.login }),
    );
    if (current?.environment !== p.mode) throw new DomainError('CONFLICT', 'mode changed');
    return setViewerBlocked(db(), p.login, p.blocked, Date.now(), p.twitchUserId);
  },
  'commands.get': () => commandAliases(),
  'commands.demoViewers': () => {
    const d = db();
    assertDemo(d);
    return d
      .select()
      .from(users)
      .all()
      .filter((u) => u.anonymizedAt === null)
      .map((u) => ({ userId: u.id, twitchUserId: u.twitchUserId, login: u.login }));
  },
  'commands.demoSend': (p: { userId: number; twitchUserId: string; message: string }) => {
    const d = db();
    assertDemo(d);
    const viewer = d
      .select()
      .from(users)
      .all()
      .find(
        (u) => u.id === p.userId && u.twitchUserId === p.twitchUserId && u.anonymizedAt === null,
      );
    if (!viewer) throw new DomainError('CONFLICT', 'viewer changed');
    const command = parseCommand(p.message, buildAliasIndex(commandAliases()));
    if (!command || !DEMO_CHAT_COMMANDS.some((c) => c === command.command)) {
      return { reply: tr('walletChat.unsupported') };
    }
    const at = Date.now();
    const reply = handleWalletDemoChat(
      d,
      {
        messageId: 'demo:' + randomUUID(),
        chatter: {
          twitchUserId: viewer.twitchUserId,
          login: viewer.login,
          displayName: viewer.displayName,
        },
        command,
        sentAt: at,
        at,
        appAt: Math.trunc(appNow()),
      },
      tr,
    );
    return { reply };
  },
  'commands.save': async (p: { aliases: unknown; mode: DataEnvironment }) => {
    if (current?.environment !== p.mode) throw new DomainError('CONFLICT', 'mode changed');
    let aliases;
    try {
      aliases = validateCommandAliases(p.aliases);
    } catch {
      throw new DomainError('INVALID_ARGUMENT', 'invalid or duplicate command alias');
    }
    const before = commandAliases();
    await confirmMessage(tr('commands.confirm'));
    const at = Date.now();
    db().transaction((tx) => {
      const d = tx as unknown as ReturnType<typeof db>;
      setSetting(d, 'chat_command_aliases_v1', aliases, at);
      writeAudit(d, {
        action: 'chat.commands_updated',
        actor: 'admin',
        targetType: 'application_settings',
        targetId: 'chat_command_aliases_v1',
        payload: { before, after: aliases },
        at,
      });
    });
    pushBanner();
    return aliases;
  },
  'config.get': () => getLatestConfig(db()),
  // Reached only through dispatch(), after the native before → after dialog.
  'config.save': (p: { config: unknown; confirmedBaseVersion: number }) =>
    svc.applyRulesChange(db(), p.config, p.confirmedBaseVersion, Date.now()),
  'audit.list': (p: { limit: number }) => svc.listAudit(db(), p.limit),
  'audit.verify': () => verifyAuditChain(db()),
  'demo.seed': (p: { size: number; distribution: 'equal' | 'realistic' | 'whale' }) =>
    svc.demoSeed(db(), p.size, p.distribution, Date.now()),
  'demo.tick': (p: { count: number }) => svc.demoTicks(db(), p.count, Date.now()),
  'demo.quickSeason': () => svc.demoQuickSeason(db(), Date.now()),
  'giveaway.status': (p: { seasonId?: number }) => ({
    ...svc.giveawayStatus(db(), Date.now(), p.seasonId),
    revealError,
  }),
  // ---- shared race session (QR-017): one clock for the desktop and every OBS source
  'race.lobbyInfo': () => recreationLobby.lobbyInfo(db()),
  'race.lobbyOpen': (p: { capacity: number; seconds: number }) =>
    recreationLobby.openLobby(db(), p.capacity, p.seconds, appNow()),
  'race.lobbyClose': (p: { id: string; cancel: boolean }) =>
    recreationLobby.closeLobby(db(), p.id, p.cancel, Math.trunc(appNow())),
  'race.lobbyDemoJoin': (p: { id: string; count: number }) => {
    const d = db();
    assertDemo(d);
    if (recreationLobby.lobbyInfo(d)?.id !== p.id)
      throw new DomainError('CONFLICT', 'lobby changed');
    const at = Math.trunc(appNow());
    let joined = 0;
    for (const u of d.select().from(users).all()) {
      if (joined >= p.count) break;
      if (recreationLobby.joinLobby(d, u.id, at, at) === 'joined') joined++;
    }
    return recreationLobby.lobbyInfo(d);
  },
  'race.recreation': async (p: {
    durationMs: number;
    size: number;
    reward: 'none' | 'qp' | 'tickets';
    amount: number;
    lobbyId?: string;
  }) => {
    const d = db();
    assertDemo(d);
    const hub = overlay().hub;
    if (hub.current?.meta.recreationId && !hub.current.meta.revealed) {
      throw new DomainError('CONFLICT', 'recreational race already pending');
    }
    await confirmMessage(
      tr('race.source.recreationConfirm', { amount: p.amount, reward: p.reward }),
    );
    if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
    const roster = d
      .select()
      .from(users)
      .all()
      .filter((u) => u.anonymizedAt === null && u.isFollower && !isEarningBlocked(d, u.id));
    for (let i = roster.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [roster[i], roster[j]] = [roster[j]!, roster[i]!];
    }
    const prepare = (target: Db, ids: number[]) =>
      recreation.prepareRecreationalRace(
        target,
        { userIds: ids, reward: p.reward, amount: p.amount },
        Math.trunc(appNow()),
      );
    let loaded = false;
    try {
      // The lobby, prepared race and session binding commit together. A failed
      // overlay load or binding rolls back all database changes, including entries.
      d.$client.transaction(() => {
        const race = p.lobbyId
          ? recreationLobby.consumeLobby(d, p.lobbyId, Math.trunc(appNow()), prepare)
          : prepare(
              d,
              roster.slice(0, p.size).map((u) => u.id),
            );
        const winner = race.participants.find((u) => u.userId === race.winnerId)!;
        const sessionId = hub.load(
          {
            participants: race.participants.map(({ name, displayName, weight }) => ({
              name,
              displayName,
              weight,
            })),
            ships: hangar.raceShips(d, race.participants),
            winnerName: winner.name,
            seed: race.seed,
            durationMs: p.durationMs,
          },
          {
            kind: 'demo',
            drawId: null,
            seasonName: null,
            prize: null,
            replay: false,
            recreationId: race.id,
          },
        );
        loaded = true;
        recreation.bindRecreationalRace(d, race.id, sessionId, Date.now());
      })();
    } catch (error) {
      if (loaded || (hub.current?.meta.recreationId && !hub.current.meta.revealed)) hub.unload();
      throw error;
    }
    return hub.trustedSnapshot();
  },
  'race.load': (p: svc.RaceLoadRequest) => {
    const currentRace = overlay().hub.current;
    if (currentRace?.meta.recreationId && !currentRace.meta.revealed) {
      throw new DomainError('CONFLICT', 'recreational race already pending');
    }
    const { input, meta } = svc.buildRaceSession(db(), p);
    overlay().hub.load(input, meta);
    return overlay().hub.trustedSnapshot();
  },
  'race.control': async (p: { action: 'play' | 'pause' | 'restart' | 'seek'; t?: number }) => {
    const hub = overlay().hub;
    const cur = hub.current;
    if (!cur) throw new DomainError('RACE_NOT_READY', 'no race loaded');
    // QR-039: on the first run of an OFFICIAL race, jumping to the finish reveals
    // the winner on air without the race. Ask first, and record it.
    if (
      p.action === 'seek' &&
      cur.meta.kind === 'official' &&
      !cur.meta.replay &&
      hub.seekWouldReveal(p.t ?? 0)
    ) {
      await confirmMessage(tr('confirm.raceSeekReveal'));
      const after = hub.current;
      if (!after || after.id !== cur.id) throw new DomainError('CONFLICT', 'race changed');
      if (cur.meta.drawId) svc.auditSeekReveal(db(), cur.meta.drawId, p.t ?? 0, Date.now());
    }
    if (
      (p.action === 'play' || p.action === 'restart') &&
      cur.meta.drawId &&
      cur.meta.kind !== 'demo'
    ) {
      // First broadcast of an official/rehearsal race is recorded; later ones are REPLAY.
      const first = svc.markRaceStarted(db(), cur.meta.drawId, cur.meta.kind, Date.now());
      if (!first && !cur.meta.replay && cur.t === 0) hub.markReplay();
    }
    if (p.action === 'play') hub.play();
    else if (p.action === 'pause') hub.pause();
    else if (p.action === 'restart') hub.restart();
    else hub.seek(p.t ?? 0);
    return hub.trustedSnapshot();
  },
  'race.recreationStatus': (p: { id: string }) => recreation.recreationalStatus(db(), p.id),
  'race.recreationHistory': (p: { limit: number }) => recreation.recreationalHistory(db(), p.limit),
  'race.recreationRetry': async (p: { id: string }) => {
    const d = db();
    assertDemo(d);
    await confirmMessage(tr('race.source.retryConfirm'));
    if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
    return recreation.retryRecreationalReward(d, p.id, Date.now());
  },
  'race.recreationCancel': async (p: { id: string; sessionId: string }) => {
    const d = db();
    assertDemo(d);
    const hub = overlay().hub;
    const verify = () => {
      const s = hub.current;
      if (
        db() !== d ||
        !s ||
        s.id !== p.sessionId ||
        s.meta.recreationId !== p.id ||
        s.meta.revealed
      ) {
        throw new DomainError('CONFLICT', 'race changed or winner revealed');
      }
    };
    verify();
    await confirmMessage(tr('race.source.recreationCancelConfirm'));
    verify();
    hub.pause();
    if (hub.seekWouldReveal(hub.current!.t)) {
      hub.play();
      throw new DomainError('CONFLICT', 'race already reached finish');
    }
    recreation.cancelRecreationalRace(d, p.id, p.sessionId, Date.now());
    hub.unload();
    return hub.trustedSnapshot();
  },
  'race.session': () => overlay().hub.trustedSnapshot(),
  'overlay.info': () => overlay().info(),
  'overlay.rotateToken': () => overlay().rotateToken(),
  'hangar.overview': () => hangar.hangarOverview(db()),
  'hangar.toggle': (p: { ship: ShipId; enabled: boolean }) => {
    hangar.setShipEnabled(db(), p.ship, p.enabled, ADMIN, appNow());
    pushQuizOverlay();
    return hangar.hangarOverview(db());
  },
  'hangar.demoRandom': () => {
    const n = hangar.demoRandomShips(db(), appNow());
    pushQuizOverlay();
    return n;
  },
  'leaderboards.get': (p: { limit: number }) => boards.leaderboards(db(), appNow(), p.limit),
  'overlay.preview': (p: {
    view: 'coin' | 'banner' | 'quiz' | 'leaderboard' | 'subalerts';
    lang: 'es' | 'en';
  }) => openOverlayPreview(p.view, p.lang),
  'nova.get': () => nova().info(),
  'nova.save': async (p: { settings: NovaSettingsDto }) => {
    // Changing where the pairing key is sent needs a trusted confirmation (QR-038).
    const from = nova().info().settings.port;
    if (p.settings.port !== from) {
      await confirmMessage(tr('nova.confirmPort', { from, to: p.settings.port }));
    }
    return nova().save(p.settings);
  },
  'nova.setKey': (p: { key: string }) => nova().setKey(p.key),
  'nova.clearKey': () => nova().clearKey(),
  'nova.test': () => nova().test(novaTr(nova().info().settings.lang, 'nova.testLine')),
  'nova.silence': () => nova().silence(),
  'giveaway.precommit': (p: { seasonId: number }) =>
    svc.giveawayOps.precommit(db(), vault, p.seasonId, Date.now()),
  'giveaway.confirmPublications': (p: {
    seasonId: number;
    manifestUrl: string;
    snapshotUrl: string;
  }) => svc.giveawayOps.confirmPublications(db(), p, Date.now()),
  'giveaway.finalize': (p: IpcRequest<'giveaway.finalize'>) => {
    const d = db();
    return drawScheduler.start(
      d,
      p.seasonId,
      () => svc.prepareFinalization(d, vault, p.seasonId, Date.now, pinLaunch()),
      (commit) => commit(),
    );
  },
  'demo.reset': async () => {
    if (current?.environment !== 'demo') throw new DomainError('DEMO_ONLY', 'demo only');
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

function expectedRenderer(): ExpectedRenderer {
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev && !app.isPackaged) return { kind: 'dev', origin: new URL(dev).origin };
  return {
    kind: 'file',
    href: pathToFileURL(join(import.meta.dirname, '../renderer/index.html')).href,
  };
}

const queue = new SerialQueue();
const drawScheduler = new DrawScheduler(queue);
let backupTimer: ReturnType<typeof setInterval> | null = null;
let backupPending = false;
const backupErrors: Partial<Record<DataEnvironment, string>> = {};

async function tickScheduledBackup(): Promise<void> {
  if (backupPending) return;
  backupPending = true;
  try {
    await queue.run(async () => {
      if (!current) return;
      const mode = current.environment;
      if (getSetting<boolean>(db(), 'backup_daily_enabled') !== true) return;
      try {
        const root = join(dataDir, 'backups', 'scheduled');
        const now = Date.now();
        await runDailyBackup(db(), root, mode, now);
        await pruneExpiredScheduledBackups(root, mode, now);
        delete backupErrors[mode];
      } catch {
        backupErrors[mode] = 'BACKUP_FAILED';
      }
    });
  } finally {
    backupPending = false;
  }
}

let coinTimer: ReturnType<typeof setInterval> | null = null;
/**
 * Coin clock review (QR-051): the app's own monotonic clock (wall clock at
 * start + elapsed monotonic time). A change of the PC clock while the app runs
 * can neither release the delayed chat announcement early nor allow a new round
 * before the previous presentation has finished on OBS.
 */
// Whole milliseconds (review C2): stored times and schemas are integers (./clock).
/** End of the current coin presentation on the app clock (spin + result). */
let coinPresentingUntil = 0;
function markCoinEnded(round: { state: string; winner?: string | null }): void {
  const onScreen =
    round.state === 'settled' && round.winner ? COIN_SPIN_MS + COIN_RESULT_MS : COIN_RESULT_MS;
  coinPresentingUntil = appNow() + onScreen;
}
/** A coin win waiting for the end of the OBS spin before going to chat (QR-042). */
let coinChatPending: {
  db: object;
  roundId: string;
  /** Bot + database + authorization scope at settlement (review O3). */
  scope: string;
  at: number;
  text: string;
} | null = null;

/** QR-042: the OBS coin source always shows the round of the OPEN database. */
function pushCoinOverlay(): void {
  try {
    overlayRuntime?.coin.update(current ? coinOverlayInput(current.db) : null);
  } catch {
    overlayRuntime?.coin.update(null); // never show a half-read round
  }
}
let coinTickPending = false;

/** QR-027: the OBS quiz source follows the open database's current quiz. */
function pushQuizOverlay(): void {
  try {
    const q = current ? quiz.currentQuiz(current.db, appNow()) : null;
    overlayRuntime?.quiz.update(
      q && current
        ? quiz.quizPublicState(q, hangar.shipsOf(current.db, [...q.game.players.keys()]))
        : null,
    );
  } catch {
    overlayRuntime?.quiz.update(null); // never show a half-read quiz
  }
}

/**
 * QR-055: sub/gift alerts. Only rows committed AFTER the database was opened
 * become alerts (history is never replayed); the last few stay in the public
 * state so a reconnecting source can skip what it already showed.
 */
let alertFeed: {
  db: unknown;
  generation: string;
  lastId: number;
  alerts: SubAlert[];
  /** Review S2: first free presentation slot (app clock). */
  nextFree: number;
} = { db: null, generation: '', lastId: 0, alerts: [], nextFree: 0 };

/** QR-044 cues of the published alerts whose card has started (read by QR-044). */
export function subsAudioEvents(): AudioEvent[] {
  return subs.subAlertAudioEvents(alertFeed.alerts, alertFeed.generation, appNow());
}
function pushSubAlerts(): void {
  if (!current) {
    overlayRuntime?.subalerts.update(null);
    return;
  }
  try {
    if (alertFeed.db !== current) {
      alertFeed = {
        db: current,
        // Review S1: ids are namespaced by this generation (row ids repeat across DBs).
        generation: randomUUID().replaceAll('-', '').slice(0, 12),
        lastId: subs.lastSubEventId(current.db),
        alerts: [],
        nextFree: 0,
      };
    }
    subs.advanceSubAlertWindow(current.db, alertFeed, appNow());
    overlayRuntime?.subalerts.update({
      mode: current.environment === 'demo' ? 'demo' : 'production',
      alerts: alertFeed.alerts,
    });
  } catch {
    overlayRuntime?.subalerts.update(null);
  }
}

/** QR-054: refresh the leaderboard source at most every 5 s (cheap read-only queries). */
let boardPushedAt = 0;
function pushLeaderboard(force = false): void {
  const now = appNow();
  if (!force && now - boardPushedAt < 5_000) return;
  boardPushedAt = now;
  try {
    overlayRuntime?.leaderboard.update(current ? boards.leaderboardPublic(current.db, now) : null);
  } catch {
    overlayRuntime?.leaderboard.update(null);
  }
}

/** QR-028 results import: the preview the owner is looking at (main process only). */
let quizResultsIntent: quiz.ResultsIntent | null = null;
/** QR-027 re-review L1: what the owner confirmed for `quiz.reward`. */
let pendingQuizReward: quiz.RewardExpectation | null = null;

/** QR-027 panel state: view, bank, OBS link status. Never the answer before the close. */
function quizState() {
  const now = appNow();
  const q = quiz.adminQuiz(db(), now);
  return {
    now,
    mode: current?.environment === 'demo' ? ('demo' as const) : ('production' as const),
    bank: quiz.quizBankStatus(db()),
    quiz: q ? quiz.quizView(q) : null,
    rules: q
      ? { answerWindowMs: q.session.rules.answerWindowMs, minPlayers: q.session.rules.minPlayers }
      : null,
    podiumTickets: getActiveConfig(db(), now).quiz.podiumTickets,
    obsClients: overlayRuntime?.quiz.clientCount() ?? 0,
    openSeason: getOpenSeasonNow(),
    walletEnabled: walletEnabled(db()),
  };
}

function getOpenSeasonNow(): boolean {
  return getOpenSeason(db()) !== null;
}

// ---------------------------------------------------------------------------
// QR-043: simplified giveaway (autopilot, prize image, OBS banner)
// ---------------------------------------------------------------------------

let autopilotReport: (simple.AutopilotReport & { at: number }) | null = null;
let autopilotBusy = false;
let autopilotTimer: ReturnType<typeof setInterval> | null = null;

/** Managed images of the OPEN database (demo and production are kept apart). */
function assetsDir(): string {
  return join(dataDir, 'giveaway-assets', current?.environment ?? 'production');
}
function assetPath(id: string): string | null {
  if (!BANNER_IMAGE_ID_RE.test(id)) return null;
  const p = join(assetsDir(), id);
  return existsSync(p) ? p : null;
}

function pushBanner(): void {
  try {
    overlayRuntime?.banner.update(current ? simple.bannerInput(current.db, Date.now()) : null);
  } catch {
    overlayRuntime?.banner.update(null);
  }
}

/** One autopilot pass, fenced on the database instance it started with. */
async function runAutopilot(): Promise<void> {
  if (autopilotBusy || !current) return;
  autopilotBusy = true;
  const dbAt = current;
  try {
    const r = await simple.autopilotStep({
      run: (work) => queue.run(() => (current === dbAt ? work(dbAt.db) : null)),
      // Review S3: the post is bound to the database, to the bot authorization
      // seen when the message was PREPARED, and to its season/draw/text, all
      // re-checked synchronously right before dispatch.
      chatScope: () => chatBot.currentScope(),
      publish: async (text, intent) => {
        if (current !== dbAt) return { ok: false, reason: 'no_bot' as const };
        const r = await chatBot.publish(
          text,
          intent.scope,
          () => current === dbAt && intent.stillValid(dbAt.db),
        );
        return current === dbAt ? r : { ok: false, reason: 'error' as const };
      },
      vault,
      now: Date.now,
    });
    if (current === dbAt) autopilotReport = { ...r, at: Date.now() };
  } catch (e) {
    if (current === dbAt) {
      autopilotReport = {
        seasonId: null,
        note: 'error',
        detail: isDomainError(e) ? e.code : 'INTERNAL',
        at: Date.now(),
      };
    }
  } finally {
    autopilotBusy = false;
    pushBanner();
  }
}

function imageError(reason: string): DomainError {
  return new DomainError('IMAGE_REJECTED', `image: ${reason}`, { reason });
}

/** Native picker → checked, decoded and re-encoded copy in the asset store. */
/** A managed image of the open database, with its decoded size (or null). */
function managedImage(id: string | null): simple.SimpleImage | null {
  if (!id) return null;
  const file = assetPath(id);
  if (!file) throw imageError('missing');
  const size = nativeImage.createFromPath(file).getSize();
  return { id, width: size.width, height: size.height };
}

async function importPrizeImage(purpose: 'image' | 'logo') {
  const opts: Electron.OpenDialogOptions = {
    title: tr(purpose === 'logo' ? 'giveawaySimple.pickLogo' : 'giveawaySimple.pickImage'),
    properties: ['openFile'],
    filters: [{ name: 'PNG, JPEG, WebP', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  };
  const r = mainWindow
    ? await dialog.showOpenDialog(mainWindow, opts)
    : await dialog.showOpenDialog(opts);
  const file = r.filePaths[0];
  if (r.canceled || !file) return null;
  const st = statSync(file);
  if (!st.isFile() || st.size === 0 || st.size > MAX_IMAGE_BYTES) throw imageError('size');
  const bytes = readFileSync(file);
  let head;
  try {
    head = inspectImage(bytes);
  } catch (e) {
    throw imageError(e instanceof ImageRejected ? e.reason : 'format');
  }
  let img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) throw imageError('format');
  const size = img.getSize();
  if (size.width < 16 || size.height < 16) throw imageError('dimensions');
  if (size.width > STORED_MAX_WIDTH) img = img.resize({ width: STORED_MAX_WIDTH, quality: 'best' });
  // Re-encode: the stored file is ours (no metadata, no trailing data).
  const out = head.kind === 'jpg' ? img.toJPEG(90) : img.toPNG();
  const ext = head.kind === 'jpg' ? 'jpg' : 'png';
  const id = `${createHash('sha256').update(out).digest('hex')}.${ext}`;
  mkdirSync(assetsDir(), { recursive: true });
  writeFileSync(join(assetsDir(), id), out);
  const final = img.getSize();
  return {
    image: { id, width: final.width, height: final.height },
    dataUrl: imageDataUrl(id),
  };
}

function imageDataUrl(id: string): string | null {
  const p = assetPath(id);
  if (!p) return null;
  const type = id.endsWith('.png')
    ? 'image/png'
    : id.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';
  return `data:${type};base64,${readFileSync(p).toString('base64')}`;
}

/** Default calendar values: last day of the month, entries close 20:30, draw 21:00. */
/** Default calendar values: open now, last day of the month, close 20:30, draw 21:00. */
function suggestDates(now: number, tz: string) {
  const local = formatZonedLocal(now, tz);
  let y = Number(local.slice(0, 4));
  let m = Number(local.slice(5, 7));
  const make = () => {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      cutoff: zonedTimeToUtc(y, m, last, 20, 30, tz),
      draw: zonedTimeToUtc(y, m, last, 21, 0, tz),
    };
  };
  let d = make();
  if (d.cutoff - now < 24 * 3_600_000) {
    m += 1;
    if (m === 13) {
      m = 1;
      y += 1;
    }
    d = make();
  }
  return {
    openingLocal: '',
    cutoffLocal: formatZonedLocal(d.cutoff, tz),
    drawLocal: formatZonedLocal(d.draw, tz),
  };
}

function simpleView(): SimpleGiveawayDto {
  const d = db();
  const now = Date.now();
  const tz = getActiveConfig(d, now).timezone;
  const id = simple.latestSimpleSeasonId(d);
  const rec = id !== null ? simple.getSimple(d, id) : null;
  const st = id !== null ? svc.giveawayStatus(d, now, id) : null;
  const season = st?.season ?? null;
  const busy = simple.busyGiveaway(d);
  const totals = id !== null && season?.state !== 'DRAFT' ? simple.roster(d, id, now) : null;
  const sched = rec ? simple.bannerSchedule(rec, now) : { showing: false, nextChangeAt: null };
  const phase = season ? simple.phaseOf(season.state) : null;
  const info = overlayRuntime?.info();
  const claim = st?.prize ?? null;
  const drawn = phase === 'drawn';
  return {
    now,
    mode: current!.environment,
    readiness: svc.launchReadiness(d, id, now, broadcasterChannel()),
    walletEnabled: walletEnabled(db()),
    timezone: season?.timezone ?? tz,
    suggest: suggestDates(now, season?.timezone ?? tz),
    seasonId: id,
    launchPaused: id !== null && simple.isGiveawayLaunchPaused(d, id),
    phase,
    name: season?.name ?? null,
    prize:
      rec?.prize ??
      (season
        ? { name: season.prizeSummary ?? '', description: '', value: '', instructions: '' }
        : null),
    opensAt: season?.opensAt ?? null,
    cutoffAt: season?.closesAt ?? null,
    drawAt: season?.drawAt ?? null,
    launchAt: st?.commitment?.roundReleaseUnixMs ?? null,
    template: rec?.template ?? null,
    image: rec?.image ?? null,
    logo: rec?.logo ?? null,
    lastLogo: rec?.logo ?? null,
    bannerVisible: rec?.bannerVisible ?? false,
    display: rec?.display ?? null,
    bannerShowing: sched.showing,
    bannerNextChangeAt: sched.nextChangeAt,
    obs: { running: info?.running ?? false, bannerClients: info?.bannerClients ?? 0 },
    steps: {
      committed: !!st?.commitment,
      published: id !== null && simple.commitmentPublished(d, id),
      closed: !!st?.snapshot,
      listPublished:
        id !== null && getChatPublications(d, id).some((x) => x.kind === 'chat_snapshot'),
      ready: phase === 'ready' || drawn,
      drawn: !!st?.result,
    },
    autopilot:
      autopilotReport && (autopilotReport.seasonId === null || autopilotReport.seasonId === id)
        ? {
            note: autopilotReport.note,
            ...(autopilotReport.detail ? { detail: autopilotReport.detail } : {}),
            at: autopilotReport.at,
          }
        : null,
    participants: totals?.participants ?? 0,
    totalDrawTickets: totals?.totalDrawTickets ?? '0',
    launching: phase === 'ready' && id !== null && drawScheduler.busy(d, id),
    entryCommands: simple.entryCommands(d),
    raceBusy: raceInUse(overlayRuntime?.hub.current ?? null),
    // Never before the race shows the winner: the claim chain opens at the reveal.
    podium: drawn && claim ? claim.candidates.map((c) => ({ rank: c.rank, name: c.name })) : null,
    prizeStatus: claim?.status ?? null,
    otherActive: busy && busy.id !== id ? busy : null,
  };
}

function parseLocal(
  value: string,
  field: 'opening' | 'cutoff' | 'draw' | 'completed',
  tz: string,
): number {
  const r = parseZonedLocal(value, tz);
  if (!r.ok) throw new DomainError('INVALID_DATE', `${field}: ${r.reason}`, { field });
  return r.utc;
}

function formatWhen(utc: number, tz: string): string {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'es-ES', {
    timeZone: tz,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(new Date(utc));
}

async function exportBannerPng(variant: 'overlay' | 'poster'): Promise<{ saved: boolean }> {
  const info = overlay().info();
  if (!info.running) throw new DomainError('INVALID_ARGUMENT', 'the overlay server is not running');
  const url = `${info.baseUrl}/overlay/banner?${new URLSearchParams({
    token: info.bannerToken,
    lang,
    export: '1',
    variant,
  })}`;
  const win = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    transparent: true,
    frame: false,
    useContentSize: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
    },
  });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    await win.loadURL(url);
    // Review S7: capture only once the page says the card, images and fonts are drawn.
    let ready = '0';
    for (let waited = 0; waited < 8000 && ready === '0'; waited += 150) {
      await new Promise((r) => setTimeout(r, 150));
      ready = String(
        await win.webContents.executeJavaScript('document.body.dataset.bannerReady ?? "0"', true),
      );
    }
    if (ready !== '1') {
      throw new DomainError(
        'EXPORT_NOT_READY',
        `banner not ready (${ready === '0' ? 'timeout' : ready})`,
      );
    }
    await new Promise((r) => setTimeout(r, 250)); // one more frame for the entrance state
    const png = (await win.webContents.capturePage()).toPNG();
    const opts: Electron.SaveDialogOptions = {
      title: tr('giveawaySimple.exportBanner'),
      defaultPath: 'anuncio-sorteo.png',
      filters: [{ name: 'PNG', extensions: ['png'] }],
    };
    const r = mainWindow
      ? await dialog.showSaveDialog(mainWindow, opts)
      : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return { saved: false };
    writeFileSync(r.filePath, png);
    return { saved: true };
  } finally {
    win.destroy();
  }
}

async function dispatch(m: IpcMethod, payload: unknown): Promise<unknown> {
  const input = ipcRequests[m].parse(payload ?? {}) as Record<string, unknown>;
  if (
    m === 'qp.adjust' ||
    m === 'tickets.adjust' ||
    m === 'wallet.adjust' ||
    m === 'balances.set'
  ) {
    const d = db();
    const context = input as unknown as Parameters<typeof svc.assertAdjustmentContext>[1];
    svc.assertAdjustmentContext(db(), context, m === 'tickets.adjust');
    await confirmInMain(m, input);
    if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
    svc.assertAdjustmentContext(d, context, m === 'tickets.adjust');
  } else if (
    m === 'giveaway.cancelScheduled' ||
    m === 'giveaway.cancelForFailure' ||
    m === 'giveaway.revealWinner' ||
    m === 'giveaway.prize' ||
    m === 'season.open' ||
    m === 'season.cancel' ||
    m === 'season.lock' ||
    m === 'giveaway.openSimple' ||
    m === 'giveaway.launch' ||
    m === 'giveaway.closeEntries' ||
    m === 'giveaway.finalize'
  ) {
    const d = db();
    const target = { mode: input.mode, seasonId: input.seasonId, opensAt: input.opensAt };
    const channel =
      m === 'giveaway.launch' || m === 'giveaway.finalize' ? pinLaunch() : broadcasterChannel;
    svc.assertGiveawayTarget(d, m, target, Date.now(), channel());
    if (m === 'giveaway.prize') {
      const request = input as IpcRequest<'giveaway.prize'>;
      if (prizeAlreadyRecorded(d, request))
        return svc.giveawayStatus(d, Date.now(), request.seasonId);
    }
    const prompt = confirmationText(m, input);
    return drawScheduler.confirm(
      () => confirmMessage(prompt),
      () => {
        if (db() !== d) throw new DomainError('CONFLICT', 'database changed');
        svc.assertGiveawayTarget(d, m, target, Date.now(), channel());
        if (confirmationText(m, input) !== prompt)
          throw new DomainError('CONFLICT', 'draw confirmation changed');
        return (handlers[m] as (p: unknown) => unknown)(input);
      },
    );
  } else if (m === 'season.createMonthly') {
    svc.assertGiveawayTarget(db(), m, { mode: input.mode }, Date.now(), null);
  } else if (SENSITIVE_METHODS.has(m)) {
    await confirmInMain(m, input);
  }
  if (PLANNED_CONFIRMATION.has(m)) {
    // QR-031: every rules change is planned and shown in MAIN; refusals that no
    // confirmation can override are raised before the dialog appears.
    const plan = svc.planRulesChange(db(), input.config, Date.now());
    svc.assertRulesChangeAllowed(plan);
    await confirmRules(plan);
    return (handlers[m] as (p: unknown) => unknown)({
      config: input.config,
      confirmedBaseVersion: plan.baseVersion,
    });
  }
  return (handlers[m] as (p: unknown) => unknown)(input);
}

function registerIpc() {
  ipcMain.handle(
    IPC_CHANNEL,
    async (
      event: IpcMainInvokeEvent,
      method: unknown,
      payload: unknown,
    ): Promise<IpcResult<unknown>> => {
      const trusted = isTrustedSender(
        {
          senderId: event.sender.id,
          trustedId: mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.id : null,
          isMainFrame: event.senderFrame !== null && event.senderFrame === event.sender.mainFrame,
          url: event.senderFrame?.url ?? '',
        },
        expectedRenderer(),
      );
      if (!trusted) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'untrusted sender' } };
      }
      if (typeof method !== 'string' || !Object.hasOwn(ipcRequests, method)) {
        return { ok: false, error: { code: 'INVALID_ARGUMENT', message: 'unknown method' } };
      }
      const m = method as IpcMethod;
      try {
        // Serialized: mode switches / resets never interleave with other calls.
        const data = await drawScheduler.dispatch(() => dispatch(m, payload));
        return { ok: true, data };
      } catch (e) {
        if (e instanceof ZodError)
          return {
            ok: false,
            error: { code: 'INVALID_ARGUMENT', message: e.issues[0]?.message ?? 'invalid' },
          };
        if (isDomainError(e)) return { ok: false, error: { code: e.code, message: e.message } };
        // OAuth/credential errors must never log raw provider or vault objects.
        if (m.startsWith('twitch.')) console.error('[ipc] Twitch operation failed');
        else console.error(`[ipc] ${m} failed`, e);
        return { ok: false, error: { code: 'INTERNAL', message: 'internal error' } };
      }
    },
  );
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

// Vite copies the renderer public directory unchanged into out/renderer.
// Keep this path local and independent of the selected profile and OBS sources.
function windowIcon() {
  const renderer =
    app.isPackaged || !process.env.ELECTRON_RENDERER_URL ? 'out/renderer' : 'src/renderer/public';
  return join(app.getAppPath(), renderer, 'quantum-play.png');
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#050B14',
    title: 'QUANTUM PLAY',
    icon: windowIcon(),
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
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.once('ready-to-show', () => win.show());

  // Never open new windows or navigate away from the app; external links go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
  return win;
}

/**
 * QR-042: preview of the OBS coin source in its own sandboxed window — the same
 * read-only page OBS loads, at 1920×1080 scaled to half size. No preload, no
 * Node, no navigation away from the local overlay server.
 */
let previewWindow: BrowserWindow | null = null;
function openOverlayPreview(
  view: 'coin' | 'banner' | 'quiz' | 'leaderboard' | 'subalerts',
  previewLang: 'es' | 'en',
): boolean {
  const info = overlay().info();
  if (!info.running) throw new DomainError('INVALID_ARGUMENT', 'the overlay server is not running');
  const url = `${info.baseUrl}/overlay/${view}?${new URLSearchParams({
    token:
      view === 'coin'
        ? info.coinToken
        : view === 'quiz'
          ? info.quizToken
          : view === 'leaderboard'
            ? info.boardToken
            : view === 'subalerts'
              ? info.alertToken
              : info.bannerToken,
    lang: previewLang,
  })}`;
  if (previewWindow && !previewWindow.isDestroyed()) previewWindow.close();
  const win = new BrowserWindow({
    width: 960,
    height: 540,
    useContentSize: true,
    title: tr(`overlays.view.${view}`),
    icon: windowIcon(),
    backgroundColor: '#20262f',
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  previewWindow = win;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // OBS renders at 1920×1080: show that canvas at 50 %.
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(0.5));
  void win.loadURL(url);
  win.on('closed', () => {
    if (previewWindow === win) previewWindow = null;
  });
  return true;
}

// Prevent two desktop instances from rotating the same public-client refresh token.
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
app.whenReady().then(async () => {
  if (!ownsInstance) return;
  lang = app.getLocale().toLowerCase().startsWith('en') ? 'en' : 'es';
  // Deny every permission request (camera, mic, notifications, …).
  // Only clipboard writes are allowed (copy manifest / chat text buttons).
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) =>
    cb(perm === 'clipboard-sanitized-write'),
  );
  await openMode(readMode());
  // QR-009: when an official or rehearsal race reveals its winner, the season
  // moves to PRIZE_PENDING (idempotent; unknown draws in this database are ignored).
  overlayRuntime = new OverlayRuntime(dataDir, (e) => {
    audioFeed.released(e);
    if (e.event.type === 'winner_revealed' && e.meta.recreationId) {
      const id = e.meta.recreationId;
      const dbAt = current;
      if (!dbAt || dbAt.environment !== 'demo') return;
      try {
        recreation.recordRecreationalFinish(
          dbAt.db,
          id,
          e.sessionId,
          Math.trunc(e.event.releasedAt),
        );
      } catch (error) {
        console.error('Recreational finish persistence failed', error);
        return;
      }
      void queue
        .run(() => {
          if (current !== dbAt) return;
          try {
            recreation.settleRecreationalRace(dbAt.db, id, e.sessionId, Date.now());
          } catch (error) {
            recreation.markRecreationalSettlementFailure(dbAt.db, id, e.sessionId, Date.now());
            throw error;
          }
        })
        .catch((error: unknown) => console.error('Recreational reward settlement failed', error));
      return;
    }
    if (e.event.type !== 'winner_revealed' || e.meta.kind === 'demo' || !e.meta.drawId) return;
    const drawId = e.meta.drawId;
    const dbAt = current;
    void queue
      .run(() =>
        dbAt && current === dbAt ? svc.revealFromRace(dbAt.db, drawId, Date.now()) : false,
      )
      .then(() => {
        if (revealError?.drawId === drawId) revealError = null;
      })
      .catch(() => {
        // Review R4: never silent; the Giveaway page asks the owner to confirm it.
        revealError = { drawId, at: Date.now() };
      });
  });
  // QR-043: the banner source may only read managed images of the open database.
  overlayRuntime.banner.setResolver((id) => assetPath(id));
  await overlayRuntime.start();
  // NOVA listens with the HUD scope only: released, public events (QR-018).
  novaRuntime = new NovaRuntime(
    dataDir,
    overlayRuntime.hub,
    {
      // Same rule as the Twitch vault: no Linux basic_text "encryption".
      available: () =>
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
      seal: (k) => safeStorage.encryptString(k).toString('base64'),
      unseal: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')),
    },
    lang,
  );
  novaRuntime.start();
  registerIpc();
  createWindow();
  void twitch.initialize().then(() => {
    twitchFeed.start();
    botFeed.start();
    chatBot.start();
    presence.start();
  });
  coinTimer = setInterval(() => {
    if (coinTickPending || !current) return;
    coinTickPending = true;
    void queue
      .run(() => {
        if (!current) return;
        const now = appNow(); // monotonic (QR-051 review), not the PC clock
        const ended = tickCoin(db(), now);
        if (ended) markCoinEnded(ended);
        // Real rounds: tell chat the result (QR-034). A WIN is announced only
        // when the 10-second OBS spin has finished (QR-042); demo stays local.
        if (ended && current.environment === 'production') {
          if (ended.state === 'settled' && ended.winner) {
            const scope = chatBot.currentScope();
            coinChatPending = scope
              ? {
                  db: current,
                  roundId: ended.id,
                  scope,
                  at: appNow() + COIN_SPIN_MS,
                  text: coinAnnouncement(ended, 'end'),
                }
              : null; // no usable bot session now: nothing to announce later
          } else {
            chatBot.announce(coinAnnouncement(ended, 'end'));
          }
        }
        if (coinChatPending && appNow() >= coinChatPending.at) {
          const p = coinChatPending;
          coinChatPending = null;
          // Same database, same stored round, same bot authorization: else dropped.
          if (p.db === current && coinOverlayInput(current.db)?.id === p.roundId) {
            chatBot.announce(p.text, p.scope);
          }
        }
        pushCoinOverlay();
        pushBanner();
        // QR-027: close the open quiz question once its answer window has passed.
        const due = quiz.quizDue(db(), appNow());
        if (due) quiz.closeQuizQuestion(db(), due, 'system', appNow());
        pushQuizOverlay();
        pushLeaderboard();
        pushSubAlerts();
      })
      .catch(() => console.error('[coin] settlement failed'))
      .finally(() => {
        coinTickPending = false;
      });
  }, 1000);
  // QR-043: internal giveaway steps (publish, close entries at the cutoff, commit).
  autopilotTimer = setInterval(() => void runAutopilot(), 3000);
  backupTimer = setInterval(() => void tickScheduledBackup(), 60_000);
  void tickScheduledBackup();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  twitchFeed.stop();
  botFeed.stop();
  chatBot.stop();
  presence.stop();
  twitch.stop();
  if (coinTimer) clearInterval(coinTimer);
  if (autopilotTimer) clearInterval(autopilotTimer);
  if (backupTimer) clearInterval(backupTimer);
});

app.on('window-all-closed', () => {
  novaRuntime?.stop();
  void overlayRuntime?.stop();
  current?.close();
  current = null;
  if (process.platform !== 'darwin') app.quit();
});
