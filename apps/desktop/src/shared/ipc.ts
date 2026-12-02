/**
 * IPC contract between the renderer (untrusted UI) and the main process.
 * Every request payload is validated with Zod in the main process before use.
 * The renderer never gets direct database, filesystem or Node.js access.
 */
import { z } from 'zod';

export const IPC_CHANNEL = 'qr:invoke';

export const ipcRequests = {
  'app.info': z.object({}),
  'app.setMode': z.object({ mode: z.enum(['production', 'demo']) }),
  'app.setLanguage': z.object({ lang: z.enum(['es', 'en']) }),
  'dashboard.get': z.object({}),
  'viewers.list': z.object({
    search: z.string().max(64).default(''),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  }),
  'qp.adjust': z.object({
    userId: z.number().int().positive(),
    kind: z.enum(['giveaway', 'loyalty']),
    amount: z
      .number()
      .int()
      .refine((n) => n !== 0, 'non-zero'),
    reason: z.string().min(3).max(500),
  }),
  'qp.recent': z.object({ limit: z.number().int().min(1).max(200).default(50) }),
  'season.current': z.object({}),
  'season.createMonthly': z.object({ prizeSummary: z.string().max(500).optional() }),
  'season.open': z.object({ seasonId: z.number().int().positive() }),
  'season.lock': z.object({ seasonId: z.number().int().positive() }),
  'season.cancel': z.object({
    seasonId: z.number().int().positive(),
    reason: z.string().min(3).max(500),
  }),
  'tickets.standings': z.object({ seasonId: z.number().int().positive().optional() }),
  'tickets.adjust': z.object({
    userId: z.number().int().positive(),
    amount: z
      .number()
      .int()
      .refine((n) => n !== 0, 'non-zero'),
    reason: z.string().min(3).max(500),
  }),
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
  'giveaway.status': z.object({}),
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
      source: z.enum(['season', 'synthetic']).default('season'),
      winner: z.enum(['weighted', 'oneTicket', 'favorite']).default('weighted'),
    }),
  ]),
  'race.control': z.object({
    action: z.enum(['play', 'pause', 'restart', 'seek']),
    t: z.number().int().min(0).max(300_000).optional(),
  }),
  'race.session': z.object({}),
  'overlay.info': z.object({}),
  'overlay.rotateToken': z.object({}),
  'giveaway.precommit': z.object({ seasonId: z.number().int().positive() }),
  'giveaway.confirmPublications': z.object({
    seasonId: z.number().int().positive(),
    manifestUrl: z.string().url().max(500),
    snapshotUrl: z.string().url().max(500),
  }),
  'giveaway.finalize': z.object({ seasonId: z.number().int().positive() }),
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
}

export interface StandingsDto {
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

export interface GiveawayStatusDto {
  now: number;
  mode: 'production' | 'demo';
  season: SeasonDto | null;
  commitment: {
    drawId: string;
    commitment: string;
    round: string;
    roundReleaseUnixMs: number;
    cutoffUnixMs: number;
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
}

export interface QuantumApi {
  invoke<M extends IpcMethod>(method: M, payload?: IpcRequest<M>): Promise<IpcResult<unknown>>;
}
