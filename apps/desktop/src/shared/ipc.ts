/**
 * IPC contract between the renderer (untrusted UI) and the main process.
 * Every request payload is validated with Zod in the main process before use.
 * The renderer never gets direct database, filesystem or Node.js access.
 */
import { z } from 'zod';
import {
  BANNER_IMAGE_ID_RE,
  bannerDisplaySchema,
  bannerTemplateSchema,
  type BannerDisplay,
  type BannerPhase,
  type BannerTemplate,
} from '@quantum-race/shared';
// Literal copies of the connector's lists: the renderer must not compile the
// Node-only connector. main/nova.ts checks at compile time that they stay in sync.
export const NOVA_EVENT_LIST = [
  'briefing',
  'countdown',
  'launch',
  'quantum_boost',
  'asteroid_collision',
  'shield_damage',
  'engine_failure',
  'overtake',
  'ship_eliminated',
  'storm_critical',
  'finalists',
  'final_jump',
  'impossible_jump',
  'winner_revealed',
] as const;
export const NOVA_PERSONALITY_LIST = [
  'epic',
  'military',
  'sports',
  'humor',
  'professional',
  'custom',
] as const;

/** NOVA commentator settings (QR-018). Validated in MAIN before they are stored. */
export const novaSettingsSchema = z.object({
  enabled: z.boolean(),
  port: z.number().int().min(1024).max(65535),
  lang: z.enum(['es', 'en']),
  personality: z.enum(NOVA_PERSONALITY_LIST),
  customPhrases: z.partialRecord(z.enum(NOVA_EVENT_LIST), z.string().max(200)),
  frequency: z.enum(['low', 'normal', 'high']),
  delayMs: z.number().int().min(0).max(10_000),
  muted: z.boolean(),
  volume: z.number().int().min(0).max(100).default(100),
  commentDemo: z.boolean(),
  commentReplay: z.boolean(),
  interruptForWinner: z.boolean(),
});
export type NovaSettingsDto = z.infer<typeof novaSettingsSchema>;

export const twitchRoleSchema = z.enum(['broadcaster', 'bot']);
export const twitchConfigSchema = z.object({
  clientId: z
    .string()
    .regex(/^[a-zA-Z0-9]{10,100}$/)
    .refine((v) => !/\s/.test(v)),
  botLogin: z
    .string()
    .regex(/^[a-z0-9_]{1,25}$/)
    .refine((v) => v !== '0zzyt0' && !/\s/.test(v)),
});
export type TwitchConfigDto = z.infer<typeof twitchConfigSchema>;
export interface TwitchRoleDto {
  state: 'disconnected' | 'pending' | 'connected' | 'unavailable';
  login?: string;
  scopes?: string[];
  code?: string;
  expiresInMs?: number;
  error: string | null;
}
/**
 * Live Twitch event feed (QR-036). Separate from OAuth on purpose: a valid
 * login says nothing about whether events arrive or the stream is live.
 */
export interface TwitchEventsDto {
  /** off = not running (no session, demo mode or not started). */
  state: 'off' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  /** Only known while events are connected; otherwise 'unknown'. */
  stream: 'unknown' | 'online' | 'offline';
  /** Fixed error category (never a raw message). */
  error: string | null;
  /** Bot chat connection (QR-012): commands and votes. */
  chat: 'off' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  /** Broadcaster receipts for this connection, including paused rewards. */
  eventDiagnostics?:
    | {
        subscriptions: number;
        giftBundles: number;
        paused: number;
        gaps: number;
        protocolErrors: number;
        processingErrors: number;
      }
    | undefined;
  /** Session-only counters; no chat text, user IDs or secrets. */
  chatDiagnostics?: {
    received: number;
    ownMessages?: number;
    noContext?: number;
    unknownCommands?: number;
    ordinaryMessages?: number;
    cooldowns?: number;
    quizAnswers?: number;
    commands: number;
    replies: number;
    dropped: number;
    processingErrors: number;
    lastSend: string | null;
    feedError: string | null;
    frames?: number;
    notifications?: number;
    ignored?: number;
    protocolErrors?: number;
    gaps?: number;
  };
  /** Estimated presence (QR-013): chat snapshots while live. */
  presence: {
    state: 'off' | 'waiting' | 'counting' | 'offline' | 'error';
    viewers: number | null;
    lastRewarded: number | null;
  };
}

export interface TwitchInfoDto {
  config: TwitchConfigDto | null;
  configError: boolean;
  channel: string;
  broadcaster: TwitchRoleDto;
  bot: TwitchRoleDto;
  events: TwitchEventsDto;
}

export interface EarningDto {
  qp: boolean;
  tickets: boolean;
}

export interface CoinDto {
  id: string;
  state: 'open' | 'settled' | 'cancelled';
  kind: 'qp' | 'tickets';
  amount: number;
  closesAt: number;
  heads: number;
  tails: number;
  winner: 'heads' | 'tails' | null;
  awarded: number;
}

export const IPC_CHANNEL = 'qr:invoke';

const drawTarget = z
  .object({
    mode: z.enum(['production', 'demo']),
    seasonId: z.number().int().positive(),
    opensAt: z.number().int().nonnegative(),
  })
  .strict();

export const ipcRequests = {
  'app.info': z.object({}),
  'audio.frame': z.object({}),
  'backup.create': z.object({}),
  'backup.inspect': z.object({}),
  'backup.restoreDemo': z.object({}),
  'backup.history': z.object({}),
  'backup.exportViewer': z.object({ twitchUserId: z.string().regex(/^[0-9]{1,20}$/) }),
  'backup.maskViewer': z.object({ twitchUserId: z.string().regex(/^[0-9]{1,20}$/) }),
  'backup.schedule': z.object({ enabled: z.boolean() }),
  'backup.export': z.object({
    kind: z.enum(['viewers', 'balances', 'tickets']),
    format: z.enum(['csv', 'json']),
  }),
  'app.setMode': z.object({ mode: z.enum(['production', 'demo']) }),
  'app.setLanguage': z.object({ lang: z.enum(['es', 'en']) }),
  'dashboard.get': z.object({}),
  'earning.get': z.object({}),
  'earning.set': z.object({ kind: z.enum(['qp', 'tickets']), enabled: z.boolean() }),
  'coin.info': z.object({}),
  'coin.open': z.object({
    kind: z.enum(['qp', 'tickets']),
    amount: z.number().int().min(1).max(1000),
    seconds: z.number().int().min(10).max(180),
  }),
  'coin.demoVotes': z.object({
    id: z.string().uuid(),
    heads: z.number().int().min(0).max(10000),
    tails: z.number().int().min(0).max(10000),
  }),
  'coin.cancel': z.object({ id: z.string().uuid() }),
  // QR-027 / QR-028: STAR CITIZEN QUIZ!
  // QR-053: subscription rewards page.
  // QR-056: ship hangar.
  'hangar.overview': z.object({}),
  'hangar.toggle': z.object({
    ship: z.enum(['falcon', 'lance', 'manta', 'hammer', 'wasp', 'raven', 'trident', 'mule']),
    enabled: z.boolean(),
  }),
  'hangar.demoRandom': z.object({}),
  // QR-054: leaderboards page.
  'leaderboards.get': z.object({ limit: z.number().int().min(1).max(200) }),
  'subs.overview': z.object({ limit: z.number().int().min(1).max(200) }),
  'subs.simulate': z.strictObject({
    viewer: z
      .strictObject({
        userId: z.number().int().positive(),
        twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
      })
      .optional(),
    redeliver: z.boolean().optional(),
    kind: z.enum(['sub', 'resub', 'gift']),
    tier: z.enum(['tier1', 'tier2', 'tier3']),
    quantity: z.number().int().min(1).max(100).optional(),
    anonymous: z.boolean().optional(),
  }),
  'quiz.state': z.object({}),
  'quiz.importBank': z.object({}),
  'quiz.create': z.object({}),
  'quiz.next': z.object({ id: z.string().uuid() }),
  'quiz.close': z.object({ id: z.string().uuid() }),
  'quiz.void': z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(200) }),
  'quiz.abandon': z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(200) }),
  'quiz.reward': z.object({ id: z.string().uuid() }),
  'quiz.demoPlayers': z.object({ id: z.string().uuid(), count: z.number().int().min(1).max(500) }),
  'quiz.demoAnswers': z.object({
    id: z.string().uuid(),
    correctPercent: z.number().int().min(0).max(100),
  }),
  'quiz.importResults': z.object({
    kind: z.enum(['json', 'csv']),
    quizId: z.string().trim().max(80).optional(),
    completedLocal: z.string().max(40).optional(),
  }),
  'quiz.confirmResults': z.object({}),
  'twitch.info': z.object({}),
  'twitch.configure': twitchConfigSchema,
  'twitch.start': z.object({ role: twitchRoleSchema }),
  'twitch.activate': z.object({ role: twitchRoleSchema }),
  'twitch.cancel': z.object({ role: twitchRoleSchema }),
  'twitch.disconnect': z.object({ role: twitchRoleSchema }),
  'twitch.reset': z.object({}),
  'balances.reset': z.object({
    userId: z.number().int().positive().optional(),
    twitchUserId: z
      .string()
      .regex(/^[0-9]{1,20}$/)
      .optional(),
    mode: z.enum(['demo', 'production']),
    reason: z.string().trim().min(3).max(500),
    tickets: z.boolean(),
    wallet: z.boolean().optional(),
    qp: z.boolean().optional(),
  }),
  'blacklist.get': z.object({}),
  'blacklist.set': z.object({
    login: z.string().trim().min(1).max(26),
    twitchUserId: z
      .string()
      .regex(/^[0-9]{1,20}$/)
      .optional(),
    blocked: z.boolean(),
    mode: z.enum(['production', 'demo']),
  }),
  'viewers.list': z.object({
    search: z.string().max(64).default(''),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  }),
  'qp.adjust': z.object({
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
    mode: z.enum(['demo', 'production']),
    kind: z.enum(['giveaway', 'loyalty', 'unified']),
    amount: z
      .number()
      .int()
      .refine((n) => n !== 0, 'non-zero'),
    reason: z.string().min(3).max(500),
  }),
  'qp.recent': z.object({ limit: z.number().int().min(1).max(200).default(50) }),
  'season.current': z.object({}),
  'season.createMonthly': z.object({
    mode: z.enum(['production', 'demo']),
    prizeSummary: z.string().max(500).optional(),
  }),
  'season.open': drawTarget,
  'season.lock': drawTarget,
  'season.cancel': drawTarget.extend({
    reason: z.string().min(3).max(500),
  }),
  'balances.set': z.object({
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
    mode: z.literal('demo'),
    kind: z.enum(['giveaway', 'loyalty', 'unified', 'wallet']),
    target: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    reason: z.string().trim().min(3).max(500),
  }),
  'wallet.status': z.object({}).strict(),
  'wallet.previewTransition': z.object({}).strict(),
  'wallet.activateProduction': z.object({ digest: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  'economy.enablePermanentQp': z.object({}),
  'wallet.redemptionView': z.object({}),
  'wallet.redeem': z.object({
    mode: z.enum(['production', 'demo']),
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
    count: z.number().int().min(1).max(1000),
    ruleVersion: z.number().int().positive(),
    rate: z.number().int().positive(),
  }),
  'wallet.recoveryPreview': z.object({}),
  'wallet.legacyGiveaways': z.object({}),
  'wallet.migrateLegacy': z.object({
    seasonId: z.number().int().positive(),
    reason: z.string().trim().min(3).max(500),
  }),
  'wallet.recoveryApply': z.object({
    seasonId: z.number().int().positive(),
    expectedTickets: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  'wallet.participationView': z.object({ seasonId: z.number().int().positive() }),
  'wallet.participationMove': z.object({
    mode: z.enum(['production', 'demo']),
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
    seasonId: z.number().int().positive(),
    count: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    direction: z.enum(['reserve', 'release']),
  }),
  'wallet.participationControl': z.object({
    mode: z.enum(['production', 'demo']),
    seasonId: z.number().int().positive(),
    paused: z.boolean(),
  }),
  'wallet.adjust': z.object({
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
    mode: z.enum(['production', 'demo']),
    amount: z
      .number()
      .int()
      .refine((n) => n !== 0, 'non-zero'),
    reason: z.string().min(3).max(500),
  }),
  'tickets.standings': z.object({ seasonId: z.number().int().positive().optional() }),
  'tickets.adjust': z.object({
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
    mode: z.enum(['demo', 'production']),
    seasonId: z.number().int().positive(),
    amount: z
      .number()
      .int()
      .refine((n) => n !== 0, 'non-zero'),
    reason: z.string().min(3).max(500),
  }),
  'commands.get': z.object({}),
  'commands.demoViewers': z.object({}),
  'commands.demoSend': z.object({
    userId: z.number().int().positive(),
    twitchUserId: z.string().regex(/^[0-9]{1,20}$/),
    message: z.string().trim().min(1).max(500),
  }),
  'commands.save': z.object({ aliases: z.unknown(), mode: z.enum(['production', 'demo']) }),
  'config.get': z.object({}),
  // Only the proposed rules: confirmation happens in the main process (QR-031).
  'config.save': z.object({ config: z.unknown() }),
  'audit.list': z.object({ limit: z.number().int().min(1).max(500).default(100) }),
  'audit.verify': z.object({}),
  'demo.seed': z.object({
    size: z.union([z.literal(10), z.literal(50), z.literal(100), z.literal(500), z.literal(1000)]),
    distribution: z.enum(['equal', 'realistic', 'whale']),
  }),
  'demo.tick': z.object({ count: z.number().int().min(1).max(50).default(1) }),
  'demo.reset': z.object({}),
  'demo.quickSeason': z.object({}),
  'giveaway.status': z.object({ seasonId: z.number().int().positive().optional() }),
  // Shared race playback session (QR-016/QR-017). Loading builds the input from the
  // FINALIZED draw (or a demo preview); nothing here can choose an official winner.
  'race.load': z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('official'),
      durationMs: z.number().int().min(30_000).max(300_000),
    }),
    z.object({
      kind: z.literal('demo'),
      durationMs: z.number().int().min(30_000).max(300_000),
      size: z.number().int().min(2).max(5000).default(50),
      source: z.enum(['season', 'synthetic', 'viewers']).default('season'),
      winner: z.enum(['weighted', 'oneTicket', 'favorite']).default('weighted'),
    }),
  ]),
  'race.lobbyInfo': z.object({}),
  'race.lobbyOpen': z.object({
    capacity: z.number().int().min(2).max(1000),
    seconds: z.number().int().min(10).max(600),
  }),
  'race.lobbyClose': z.object({ id: z.string().uuid(), cancel: z.boolean() }),
  'race.lobbyDemoJoin': z.object({
    id: z.string().uuid(),
    count: z.number().int().min(1).max(1000),
  }),
  'race.recreation': z.object({
    lobbyId: z.string().uuid().optional(),
    durationMs: z.number().int().min(90000).max(120000),
    size: z.number().int().min(2).max(1000),
    reward: z.enum(['none', 'qp', 'tickets']),
    amount: z.number().int().min(0).max(1000),
  }),
  'race.control': z.object({
    action: z.enum(['play', 'pause', 'restart', 'seek']),
    t: z.number().int().min(0).max(300_000).optional(),
  }),
  'race.session': z.object({}),
  'race.recreationCancel': z.object({ id: z.string().uuid(), sessionId: z.string().uuid() }),
  'race.recreationStatus': z.object({ id: z.string().uuid() }),
  'race.recreationHistory': z.object({ limit: z.number().int().min(1).max(100).default(50) }),
  'race.recreationRetry': z.object({ id: z.string().uuid() }),
  'overlay.info': z.object({}),
  'overlay.rotateToken': z.object({}),
  // QR-042: open a local preview window of the coin source (read-only page).
  'overlay.preview': z.object({
    view: z.enum(['coin', 'banner', 'quiz', 'leaderboard', 'subalerts']),
    lang: z.enum(['es', 'en']),
  }),
  // NOVA AI commentator (QR-018). The pairing key is write-only: it never comes back.
  'nova.get': z.object({}),
  'nova.save': z.object({ settings: novaSettingsSchema }),
  'nova.setKey': z.object({
    key: z
      .string()
      .min(16)
      .max(256)
      .regex(/^[\x21-\x7E]+$/, 'printable ASCII only'),
  }),
  'nova.clearKey': z.object({}),
  'nova.test': z.object({}),
  'nova.silence': z.object({}),
  'giveaway.precommit': z.object({ seasonId: z.number().int().positive() }),
  'giveaway.confirmPublications': z.object({
    seasonId: z.number().int().positive(),
    manifestUrl: z.string().url().max(500),
    snapshotUrl: z.string().url().max(500),
  }),
  'giveaway.finalize': drawTarget,
  // QR-007: public cancellation under the published failure policy.
  'giveaway.revealWinner': drawTarget,
  'giveaway.prize': drawTarget
    .extend({
      action: z.enum(['contacted', 'claimed', 'delivered', 'declined']),
      note: z.string().max(500),
      medium: z.enum(['twitch_whisper', 'discord', 'email', 'other']).optional(),
      reason: z.enum(['refused', 'ineligible', 'no_response', 'expired']).optional(),
      // QR-052: when the person answered, for a timely claim recorded later.
      respondedAt: z.number().int().positive().max(8_640_000_000_000_000).optional(),
      // Review A1: what the owner saw, and one id per owner action.
      expect: z.object({
        drawId: z.string().min(1).max(80),
        rank: z.number().int().min(1).max(10),
        revision: z.number().int().min(0),
      }),
      opId: z.string().regex(/^[A-Za-z0-9-]{16,64}$/),
    })
    .refine(
      (p) =>
        (p.action === 'contacted') === (p.medium !== undefined) &&
        (p.action === 'declined') === (p.reason !== undefined) &&
        (p.respondedAt === undefined || (p.action === 'claimed' && p.note.trim().length >= 3)),
    ),
  'giveaway.cancelForFailure': drawTarget.extend({
    note: z.string().trim().min(3).max(500),
  }),
  // ---- QR-043 simplified giveaway
  'giveaway.simple': z.object({}),
  'giveaway.pickImage': z.object({ purpose: z.enum(['image', 'logo']) }),
  'giveaway.image': z.object({ id: z.string().regex(BANNER_IMAGE_ID_RE) }),
  'giveaway.openSimple': z.object({
    mode: z.enum(['production', 'demo']),
    name: z.string().trim().min(1).max(80),
    prize: z.object({
      name: z.string().trim().min(1).max(120),
      description: z.string().max(400),
      value: z.string().max(40),
      instructions: z.string().max(160),
    }),
    /** Calendar values "YYYY-MM-DDTHH:mm" in the configured timezone; "" = open now. */
    openingLocal: z.string().max(16),
    cutoffLocal: z.string().max(16),
    drawLocal: z.string().max(16),
    template: bannerTemplateSchema,
    display: bannerDisplaySchema,
    imageId: z.string().regex(BANNER_IMAGE_ID_RE).nullable(),
    logoId: z.string().regex(BANNER_IMAGE_ID_RE).nullable(),
  }),
  'giveaway.reschedule': z.object({
    seasonId: z.number().int().positive(),
    mode: z.enum(['production', 'demo']),
    openingLocal: z.string().length(16),
    cutoffLocal: z.string().length(16),
    drawLocal: z.string().length(16),
    reason: z.string().trim().min(3).max(500),
  }),
  'giveaway.control': z.object({
    seasonId: z.number().int().positive(),
    mode: z.enum(['production', 'demo']),
    action: z.enum(['pause', 'resume', 'archive']),
    reason: z.string().trim().min(3).max(500),
  }),
  'giveaway.cancelScheduled': z.object({
    seasonId: z.number().int().positive(),
    mode: z.enum(['production', 'demo']),
    reason: z.string().trim().min(3).max(500),
  }),
  'giveaway.banner': z.object({
    seasonId: z.number().int().positive(),
    template: bannerTemplateSchema.optional(),
    visible: z.boolean().optional(),
    display: bannerDisplaySchema.optional(),
    logoId: z.string().regex(BANNER_IMAGE_ID_RE).nullable().optional(),
  }),
  'giveaway.templates': z.object({}),
  'giveaway.saveTemplate': z.object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(40),
    template: bannerTemplateSchema,
  }),
  'giveaway.deleteTemplate': z.object({ id: z.string().uuid() }),
  'giveaway.roster': z.object({ seasonId: z.number().int().positive() }),
  'giveaway.exportRoster': z.object({
    seasonId: z.number().int().positive(),
    format: z.enum(['csv', 'json']),
  }),
  'giveaway.exportBanner': z.object({ variant: z.enum(['overlay', 'poster']) }),
  'giveaway.exportCancellation': z.object({ seasonId: z.number().int().positive() }),
  'giveaway.closeEntries': drawTarget,
  'giveaway.launch': drawTarget.extend({ hideBanner: z.boolean() }),
  'giveaway.history': z.object({}),
  // ---- QR-045 public verification repository (owner set-up)
  'giveaway.calendar': z.object({
    year: z.number().int().min(2024).max(2100),
    month: z.number().int().min(1).max(12),
  }),
} as const;

export type IpcMethod = keyof typeof ipcRequests;
export type IpcRequest<M extends IpcMethod> = z.input<(typeof ipcRequests)[M]>;

export type IpcResult<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

// ---- Response shapes -------------------------------------------------------

export interface AppInfo {
  version: string;
  mode: 'production' | 'demo';
  platform: string;
  electron: string;
}

export interface SeasonDto {
  id: number;
  name: string;
  state: string;
  opensAt: number;
  closesAt: number;
  drawAt: number;
  timezone: string;
  prizeSummary: string | null;
}

export interface DashboardDto {
  legacySimulationBlocked: boolean;
  mode: 'production' | 'demo';
  twitch: { connected: boolean; channel: string | null; live: boolean };
  viewers: number;
  subscribers: { tier1: number; tier2: number; tier3: number };
  qp: { giveawayDistributed: number; loyaltyDistributed: number };
  season: SeasonDto | null;
  seasonTickets: number;
  seasonParticipants: number;
  topPilots: Array<{ login: string; displayName: string; tickets: number; probability: string }>;
  latestSubs: Array<{ displayName: string; tier: string; at: number }>;
  latestGifts: Array<{ displayName: string | null; quantity: number; at: number }>;
  latestQuiz: Array<{ displayName: string; position: number; tickets: number; at: number }>;
  dailyGiveawayQp: Array<{ day: string; qp: number }>;
  dailyTickets: Array<{ day: string; tickets: number }>;
  health: {
    database: 'ok' | 'error';
    auditChain: 'ok' | 'broken';
    ledgerMismatches: number;
    overlay: 'not_configured';
  };
}

export interface ViewerRow {
  id: number;
  twitchUserId: string;
  login: string;
  displayName: string;
  category: string;
  giveawayQp: number;
  loyaltyQp: number;
  tickets: number;
  recoverableTickets?: number;
  wallet?: {
    available: number;
    reserved: number;
    frozen: number;
    recovered: number;
    historical: number;
  };
}

export interface StandingsDto {
  mode: 'demo' | 'production';
  canOpen: boolean;
  season: SeasonDto | null;
  totalTickets: number;
  rows: Array<{
    userId: number;
    login: string;
    displayName: string;
    tickets: number;
    probability: string;
  }>;
}

export interface QpTxRow {
  id: number;
  displayName: string;
  kind: string;
  amount: number;
  source: string;
  reason: string | null;
  createdAt: number;
}

export interface AuditRow {
  id: number;
  action: string;
  actor: string;
  targetType: string | null;
  targetId: string | null;
  payloadJson: string;
  createdAt: number;
  hash: string;
}

/** QR-043: the simplified giveaway view (no hashes, rounds or identifiers). */
export type WalletTransitionPreview =
  | { state: 'active' | 'game' | 'season' }
  | {
      state: 'ready';
      digest: string;
      tickets: number;
      viewers: number;
      seasons: number;
      rate: number;
    };

export interface LaunchReadiness {
  approvalRequired: boolean;
  status: 'pending' | 'paused' | 'channel' | 'records' | 'waiting' | 'expired' | 'ready';
  deadlineAt: number | null;
}

export interface SimpleGiveawayDto {
  readiness: LaunchReadiness;
  walletEnabled: boolean;
  now: number;
  mode: 'production' | 'demo';
  timezone: string;
  /** Default calendar values for a new giveaway (configured timezone). */
  suggest: { openingLocal: string; cutoffLocal: string; drawLocal: string };
  seasonId: number | null;
  launchPaused?: boolean;
  phase: BannerPhase | null;
  name: string | null;
  prize: { name: string; description: string; value: string; instructions: string } | null;
  opensAt: number | null;
  cutoffAt: number | null;
  drawAt: number | null;
  /** When «Lanzar sorteo» becomes possible. */
  launchAt: number | null;
  template: BannerTemplate | null;
  image: { id: string; width: number; height: number } | null;
  logo: { id: string; width: number; height: number } | null;
  /** Logo of the latest giveaway, offered for the next one. */
  lastLogo: { id: string; width: number; height: number } | null;
  bannerVisible: boolean;
  display: BannerDisplay | null;
  bannerShowing: boolean;
  bannerNextChangeAt: number | null;
  obs: { running: boolean; bannerClients: number };
  /** Internal steps done (for the checklist). */
  steps: {
    committed: boolean;
    published: boolean;
    closed: boolean;
    listPublished: boolean;
    ready: boolean;
    drawn: boolean;
  };
  autopilot: {
    note:
      | 'ok'
      | 'waiting_bot'
      | 'publish_failed'
      | 'commitment_late'
      | 'too_late'
      | 'opening_missed'
      | 'error';
    detail?: string;
    at: number;
  } | null;
  participants: number;
  totalDrawTickets: string;
  launching: boolean;
  /** Winner + reserves, ONLY once the race revealed the winner. */
  podium: Array<{ rank: number; name: string }> | null;
  prizeStatus: 'pending' | 'contacted' | 'claimed' | 'delivered' | 'forfeited' | null;
  /** Another season is running (opened with the technical flow). */
  otherActive: { id: number; name: string; state: string } | null;
}

export interface SavedTemplateDto {
  id: string;
  name: string;
  template: BannerTemplate;
  savedAt: number;
}

export interface GiveawayHistoryDto {
  rows: Array<{
    seasonId: number;
    name: string;
    prize: string;
    phase: BannerPhase;
    imageId: string | null;
    opensAt: number;
    drawAt: number;
    participants: number;
    totalTickets: string;
    winner: string | null;
    reserves: string[];
    recipient: string | null;
    prizeStatus: 'pending' | 'contacted' | 'claimed' | 'delivered' | 'forfeited' | null;
    template: BannerTemplate | null;
    redraws: number;
    /** Review D3: a public cancellation record can be exported. */
    cancellationRecord: boolean;
  }>;
}

export interface GiveawayCalendarDto {
  timezone: string;
  events: Array<{
    seasonId: number;
    name: string;
    kind: 'opening' | 'cutoff' | 'draw' | 'claimDeadline';
    at: number;
    phase: BannerPhase;
  }>;
}

export interface RosterDto {
  seasonId: number;
  frozen: boolean;
  cap: number | null;
  participants: number;
  totalDrawTickets: string;
  rows: Array<{ login: string; displayName: string; tickets: number; drawTickets: number }>;
}

export interface GiveawayStatusDto {
  now: number;
  mode: 'production' | 'demo';
  season: SeasonDto | null;
  commitment: {
    drawId: string;
    commitment: string;
    round: string;
    roundReleaseUnixMs: number;
    /** ADR-0005 v1: the same round may be retried until this time (release + 24 h). */
    retryDeadlineUnixMs: number;
    cutoffUnixMs: number;
    /** Rules bound in the published manifest (QR-007); null for older manifests. */
    rules: { drawCap: string | null; giveawayQpPerTicket: string; rulesHash: string | null } | null;
    manifestJson: string;
    manifestHash: string;
    paidAdvantages: { loyaltyBonusTickets: boolean; quizShield: boolean };
  } | null;
  snapshot: { hash: string; total: string; participants: number; text: string } | null;
  publications: Array<{ kind: string; url: string }>;
  result: {
    /** Twitch login (public name in the verification file). */
    winnerLogin: string;
    winnerDisplayName: string;
    winnerTickets: string;
    totalTickets: string;
    index: string;
    counter: string;
    envelopeJson: string;
  } | null;
  /** Which failure-policy cancellation applies right now, if any (QR-007). */
  failure: 'publication_missed' | 'beacon_unavailable' | 'opening_missed' | null;
  /** QR-009 prize delivery (private; owner only). */
  prize: {
    /** forfeited = nobody in the chain claimed it: a new draw is due (ADR-0016). */
    status: 'pending' | 'contacted' | 'claimed' | 'delivered' | 'forfeited';
    /** Winner (rank 1) and reserves (QR-ALT-V1), Twitch logins as published. */
    candidates: Array<{ rank: number; name: string }>;
    /** Review A2: end of the current person's window to answer. */
    turnDeadlineAt: number;
    /** QR-052: start of the current person's turn (earliest valid answer time). */
    turnStartedAt: number;
    /** True when the draw published one window per person (rules v3). */
    perPersonWindows: boolean;
    /** Review A1: sent back with every action (stale actions are refused). */
    drawId: string;
    revision: number;
    /** Every recorded contact: rank, medium and date/time (owner policy). */
    contacts: Array<{
      rank: number;
      medium: 'twitch_whisper' | 'discord' | 'email' | 'other';
      at: number;
    }>;
    currentRank: number;
    prize: string | null;
    deadlineAt: number;
    contactedAt: number | null;
    claimedAt: number | null;
    closedAt: number | null;
    note: string | null;
  } | null;
  /** Every season whose committed draw is not finished yet (review R2). */
  unfinished: Array<{ seasonId: number; name: string; state: string }>;
  /** The race reveal could not be recorded automatically (review R4). */
  revealError: { drawId: string; at: number } | null;
  /** Latest public cancellation record (seed revealed), to publish or re-publish. */
  lastCancellation: {
    seasonId: number;
    reason: 'beacon_unavailable' | 'publication_missed' | 'operator';
    recordJson: string;
    at: number;
  } | null;
}

/** What the Race Director needs to build a plan with the race engine. */
export interface RaceStartDto {
  /** official = production draw; rehearsal = finalized demo draw; demo = preview only. */
  kind: 'official' | 'rehearsal' | 'demo';
  drawId: string | null;
  seasonName: string | null;
  prize: string | null;
  input: {
    participants: Array<{ name: string; displayName: string; weight: number }>;
    winnerName: string;
    seed: number;
    /** QR-056: hangar ship per pilot name (cosmetic only). */
    ships?: Record<string, string>;
  };
}

/** Trusted session snapshot for the desktop player (mirrors overlay-server TrustedSnapshot). */
export interface RaceSessionDto {
  sessionId: string | null;
  version: number;
  serverNow: number;
  meta: {
    kind: 'official' | 'rehearsal' | 'demo';
    drawId: string | null;
    seasonName: string | null;
    prize: string | null;
    replay: boolean;
    recreationId?: string;
    revealed?: boolean;
  } | null;
  input: (RaceStartDto['input'] & { durationMs: number }) | null;
  clock: {
    status: 'ready' | 'playing' | 'paused' | 'ended';
    anchorRealMs: number;
    anchorRaceMs: number;
  } | null;
}

export interface OverlayInfoDto {
  running: boolean;
  error: string | null;
  port: number;
  baseUrl: string;
  /** Key for the trusted race source. Shown only in this desktop window. */
  raceToken: string;
  /** Key for HUD-only sources (standings, countdown, winner, alerts, prize). */
  hudToken: string;
  /** QR-042: key for the Heads or Tails source (coin aggregates only). */
  coinToken: string;
  /** OBS coin sources connected right now. */
  coinClients: number;
  /** QR-043: key for the giveaway banner source (public giveaway info only). */
  bannerToken: string;
  /** OBS banner sources connected right now. */
  bannerClients: number;
  /** QR-027: STAR CITIZEN QUIZ! source key and connected sources. */
  quizToken: string;
  quizClients: number;
  /** QR-054 leaderboard source. */
  boardToken: string;
  boardClients: number;
  /** QR-055 sub/gift alerts source. */
  alertToken: string;
  alertClients: number;
}

export interface NovaInfoDto {
  settings: NovaSettingsDto;
  /** A pairing key is stored (its value is never sent to the renderer). */
  keySet: boolean;
  /** The key is sealed with the OS credential store. */
  keyProtected: boolean;
  /** No secure storage: the key is kept in memory only until the app closes. */
  keySessionOnly: boolean;
  /** Why a stored key needs attention (QR-038 N3); null when all is well. */
  keyIssue: 'unusable' | 'weak_removed' | 'rotate' | 'plain_left_on_disk' | null;
  status: {
    connection: 'disabled' | 'online' | 'offline' | 'unauthorized' | 'error';
    novaVersion: string | null;
    phraseVolume: boolean;
    sent: number;
    dropped: number;
    lastLine: string | null;
    lastSentAt: number | null;
  };
}

export interface NovaTestDto {
  outcome:
    'queued' | 'duplicate' | 'rate_limited' | 'unauthorized' | 'rejected' | 'offline' | 'error';
}

export interface QuantumApi {
  invoke<M extends IpcMethod>(method: M, payload?: IpcRequest<M>): Promise<IpcResult<unknown>>;
}

// ---- QR-027 / QR-028: STAR CITIZEN QUIZ! ----

export type QuizLabel = 'A' | 'B' | 'C' | 'D';

export interface QuizViewDto {
  id: string;
  mode: 'production' | 'demo';
  status: 'lobby' | 'running' | 'finished' | 'rewarded' | 'abandoned';
  phase: 'LOBBY' | 'QUESTION' | 'REVEAL' | 'FINISHED';
  players: Array<{
    userId: number;
    name: string;
    alive: boolean;
    shields: number;
    score: number;
    eliminatedAt: number | null;
  }>;
  alive: number;
  question: {
    number: number;
    level: string;
    category: string;
    text: string;
    options: Array<{ label: QuizLabel; text: string }>;
    openedAt: number;
    closesAt: number;
    answered: number;
    /** Only once the question is closed. */
    correctLabel: QuizLabel | null;
    explanation: string | null;
  } | null;
  last: {
    number: number;
    correct: number[];
    shieldSaved: number[];
    eliminated: number[];
    voidedBecauseAllFailed: boolean;
    voidedByHost?: boolean;
  } | null;
  podium: Array<{ position: number; userId: number; name: string; score: number }>;
  questionsPlayed: number;
}

export interface QuizStateDto {
  now: number;
  mode: 'production' | 'demo';
  bank: {
    active: number;
    perLevel: Record<string, number>;
    unused: number;
    bank: { title: string; version: string; importedAt: number } | null;
  };
  quiz: QuizViewDto | null;
  rules: { answerWindowMs: number; minPlayers: number } | null;
  podiumTickets: { first: number; second: number; third: number };
  obsClients: number;
  openSeason: boolean;
  walletEnabled: boolean;
}

export interface QuizBankImportDto {
  cancelled: boolean;
  result?: {
    ok: boolean;
    errors: Array<{ questionId?: string; code: string; message: string }>;
    warnings: Array<{ questionId?: string; code: string; message: string }>;
    added: number;
    updated: number;
    unchanged: number;
    deactivated: number;
    active: number;
  };
}

export interface QuizResultsPreviewDto {
  quizId: string;
  completedAt: number;
  ok: boolean;
  rows: Array<{
    twitchUserId: string;
    username: string;
    position: number;
    score: number;
    userId: number | null;
    tickets: number;
    problem: string | null;
  }>;
  problems: string[];
}

/** QR-053: "Recompensas de Sub" page. */
export interface SubOverviewDto {
  active: { tier1: number; tier2: number; tier3: number; gifted: number };
  month: {
    subs: number;
    resubs: number;
    giftBundles: number;
    giftedSubs: number;
    anonymousBundles: number;
    loyaltyQp: number;
  };
  qpEarningOn: boolean;
  recent: Array<{
    id: number;
    kind: 'sub' | 'resub' | 'gift' | 'gift_received' | 'end';
    name: string | null;
    tier: string | null;
    quantity: number | null;
    months: number | null;
    anonymous: boolean;
    loyaltyQp: number;
    outcome: string;
    at: number;
  }>;
}

/** QR-054: leaderboards page. */
export interface LeaderboardsDto {
  mode: 'production' | 'demo';
  season: string | null;
  boards: Array<{
    key: 'tickets' | 'qp' | 'giveawayQp' | 'loyaltyQp' | 'quiz' | 'coin';
    rows: Array<{ rank: number; name: string; value: number; extra: number | null }>;
  }>;
}

/** QR-056: ship hangar page. */
export interface HangarDto {
  ships: Array<{
    id: 'falcon' | 'lance' | 'manta' | 'hammer' | 'wasp' | 'raven' | 'trident' | 'mule';
    enabled: boolean;
    pilots: number;
    flying: number;
    isDefault: boolean;
  }>;
  chosen: number;
}
