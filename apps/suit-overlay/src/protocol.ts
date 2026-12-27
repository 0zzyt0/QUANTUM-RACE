/**
 * SQP-012 — ADR-0023 §8 read-only overlay protocol contract.
 * Isolated here so it swaps cleanly to Claude's `ts-rs` generated
 * `packages/suit-protocol` types once SQP-005 lands.
 */

import type { BannerTemplate } from '@quantum-race/suit-renderers/banner-template';

export const SUIT_OVERLAY_VIEWS = [
  'balance',
  'ranking',
  'giveaway',
  'alerts',
  'banner',
  'hangar',
  'coin',
  'quiz',
  'race',
  'mining',
  'datahack',
] as const;

export type SuitOverlayView = (typeof SUIT_OVERLAY_VIEWS)[number];

export interface SuitOverlayEnvelope<TPayload = unknown> {
  v: 1;
  type: 'snapshot' | 'event';
  topic: string;
  seq: number;
  at: number;
  serverNow?: number;
  /** Optional stable audio/visual cue id (never replayed from initial reconnect snapshot). */
  cue?: string | null;
  payload: TPayload;
}

export interface BalancePayload {
  qc: number;
  tickets: number;
  wallets: number;
  environment?: 'demo' | 'production';
}

export interface RankingEntry {
  rank: number;
  displayName: string;
  qc: number;
  tickets?: number;
  delta?: number | null;
}

export interface RankingPayload {
  title?: string;
  board?: 'qc' | 'tickets' | 'quiz' | 'coin';
  entries: readonly RankingEntry[];
}

export type AlertKind = 'follow' | 'sub' | 'resub' | 'gift_sub' | 'bits' | 'raid';

export interface AlertEventItem {
  id: string;
  kind: AlertKind;
  /** Display name, or null for anonymous gifts (never expose private user IDs). */
  displayName: string | null;
  amount?: number;
  tier?: 1 | 2 | 3;
  months?: number;
  qcAwarded?: number;
  message?: string;
  durationMs?: number;
  /** A rehearsal sent from the app (SQP-036): shown with a TEST tag. */
  test?: boolean;
}

export interface AlertsPayload {
  items: readonly AlertEventItem[];
  /**
   * Kinds with a sound file the streamer chose, mapped to its version
   * (SQP-036). Other kinds play their built-in sound.
   */
  sounds?: Partial<Record<AlertKind, string>>;
  style?: 'cyber-deck' | 'quantum-surge' | 'minimal-hud';
}

export type BannerFormat = 'bar' | 'card' | 'hero' | 'ticker';
export type BannerTone = 'cyan' | 'amber' | 'violet' | 'emerald';

export interface BannerPayload {
  visible: boolean;
  title: string;
  prizeLabel: string;
  isPublic: boolean;
  /** Layout format chosen in the live banner editor (`SQP-068`). */
  format?: BannerFormat;
  /** Accent palette (`cyan`, `amber`, `violet`, `emerald`). */
  tone?: BannerTone;
  /** Renders without opaque card backing for seamless HUD placement over gameplay. */
  transparentBg?: boolean;
  /** Enables Star Citizen MobiGlas holographic scanlines, prism sheen and emitter glow. */
  hologram?: boolean;
  /** Optional eyebrow tag overriding the default public/monthly badge text. */
  tag?: string;
  /** Optional secondary promo line. */
  subtitle?: string;
  /** Optional estimated prize value shown when `template.showValue` is on (`SQP-081`). */
  prizeValue?: string;
  /** Active profile mode (`demo` renders DEMO badge without real side effects). */
  mode?: 'demo' | 'production' | null;
  /** Served by suit-overlay at `/banner-media/<sha256>.<ext>?token=<key>` (`SQP-081`). */
  prizeImageUrl?: string | null;
  logoImageUrl?: string | null;
  sponsorLogoUrl?: string | null;
  closesAtMs?: number | null;
  drawAtMs?: number | null;
  participantCount?: number | null;
  totalTickets?: number | null;
  entryCommand?: string;
  /** Full v1 `bannerTemplateSchema` customization (`SQP-081`). */
  template?: Partial<BannerTemplate> | null;
}

export type GiveawayOverlayState =
  'scheduled' | 'open' | 'closed' | 'drawn' | 'cancelled' | 'no_winner';

export interface GiveawayOverlayEntrant {
  displayName: string;
  weight: number;
}

export interface GiveawayPayload {
  id?: string;
  name: string;
  state: GiveawayOverlayState;
  isPublic: boolean;
  prizeLabel: string;
  prizeImageUrl?: string | null;
  sponsorLogoUrl?: string | null;
  opensAtMs?: number | null;
  closesAtMs?: number | null;
  entryCommand?: string;
  participantCount: number;
  totalWeight: number;
  /** Optional public entrant display names & weights for the OBS draw roulette (never user IDs). */
  entrants?: ReadonlyArray<GiveawayOverlayEntrant> | null;
  /** Populated ONLY when `state === 'drawn'` (ADR-0023 §8 secrecy rule). */
  winnerDisplayName?: string | null;
  /** Populated ONLY when `state === 'drawn'` (ADR-0023 §8 secrecy rule). */
  winnerWeight?: number | null;
  excludedCount?: number | null;
  cancelReason?: string | null;
  /**
   * Explicit streamer launch sequence (`SQP-084`): `0` = drawn but waiting for
   * streamer to press the green Launch button in SUIT Desktop; `>= 1` = spin!
   */
  rouletteLaunchSeq?: number;
}

export type GamePhase = 'idle' | 'lobby' | 'running' | 'safety_delay' | 'reveal' | 'finished';

export interface GameStagePayload {
  game: 'coin' | 'quiz' | 'race' | 'mining' | 'datahack' | 'hangar';
  phase: GamePhase;
  round?: number;
  totalRounds?: number;
  participantCount: number;
  entryFeeQc?: number;
  prizeLabel?: string;
  timerEndsAtMs?: number | null;
  cosmeticSeed?: number;
  /** Public summary text safe for OBS (never hidden answers/words/slots). */
  headline?: string;
  maskedPrompt?: string;
}

/** Validate an incoming WebSocket JSON message against ADR-0023 §8 envelope shape. */
export function parseOverlayEnvelope(raw: unknown): SuitOverlayEnvelope | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.v !== 1) return null;
  if (obj.type !== 'snapshot' && obj.type !== 'event') return null;
  if (typeof obj.topic !== 'string' || obj.topic.length === 0) return null;
  if (typeof obj.seq !== 'number' || !Number.isFinite(obj.seq) || obj.seq < 0) return null;
  if (typeof obj.at !== 'number' || !Number.isFinite(obj.at)) return null;
  if (
    obj.serverNow !== undefined &&
    (typeof obj.serverNow !== 'number' || !Number.isFinite(obj.serverNow))
  ) {
    return null;
  }
  if (obj.cue !== undefined && obj.cue !== null && typeof obj.cue !== 'string') {
    return null;
  }
  return {
    v: 1,
    type: obj.type,
    topic: obj.topic,
    seq: obj.seq,
    at: obj.at,
    serverNow: obj.serverNow,
    cue: obj.cue,
    payload: obj.payload,
  };
}

/**
 * Defense-in-depth secrecy filter: never render a giveaway winner unless the
 * authoritative Rust backend explicitly committed `state === 'drawn'`.
 */
export function sanitizeGiveawayPayload(payload: GiveawayPayload): GiveawayPayload {
  if (payload.state !== 'drawn') {
    return { ...payload, winnerDisplayName: null, winnerWeight: null };
  }
  return payload;
}

/** Validate safe loopback media URLs served by `suit-overlay` (`/media/<hash>.<ext>`). */
export function isSafeMediaUrl(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  return /^\/media\/[a-f0-9]{16,64}\.(png|jpe?g|webp|gif)$/i.test(url);
}

/** Validate safe key-gated banner media paths (`/banner-media/<64-hex>.<png|jpg|webp>`, SQP-081). */
export function isSafeBannerMediaPath(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  return /^\/banner-media\/[0-9a-f]{64}\.(png|jpg|webp)$/.test(url);
}

/** Builds an authenticated same-origin `<img>` src for `/banner-media/<id>?token=<banner_key>`. */
export function resolveBannerMediaSrc(
  rawPath: string | null | undefined,
  token: string,
): string | null {
  if (isSafeBannerMediaPath(rawPath)) {
    if (!token) return null;
    return `${rawPath}?token=${encodeURIComponent(token)}`;
  }
  if (isSafeMediaUrl(rawPath)) {
    return rawPath;
  }
  return null;
}

/**
 * Tracks seen cue & alert IDs across reconnects so initial snapshots NEVER
 * replay historical alerts or audio/visual cues (ADR-0023 §8).
 */
export class CueDeduplicator {
  private readonly seen = new Set<string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 256) {
    this.maxEntries = maxEntries;
  }

  /** Record IDs from a reconnect snapshot without firing them. */
  seed(ids: readonly string[]): void {
    for (const id of ids) {
      if (id) this.remember(id);
    }
  }

  /** Returns true only the first time an ID is observed. */
  accept(id: string | null | undefined): boolean {
    if (!id) return false;
    if (this.seen.has(id)) return false;
    this.remember(id);
    return true;
  }

  has(id: string): boolean {
    return this.seen.has(id);
  }

  clear(): void {
    this.seen.clear();
  }

  private remember(id: string): void {
    if (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    this.seen.add(id);
  }
}
