/**
 * QR-043 — simplified monthly giveaway (owner request 2026-12-07, ADR-0017).
 *
 * The owner sees: open (name, prize, image, two calendar dates) → open period
 * with the participant list and an OBS banner → entries close by themselves →
 * «Lanzar sorteo». The technical steps of ADR-0005 still happen, in the same
 * order and with the same checks, but as internal operations:
 *
 *   open        createSeason + openSeasonWithCarryOver + precommitDraw
 *   (bot)       commitment text posted in Twitch chat before the cutoff
 *   at cutoff   lockWithSnapshot (refused after the beacon round, as before)
 *   (bot)       snapshot text posted in Twitch chat before the beacon round
 *   then        commitWithChatEvidence → DRAW_COMMITTED
 *   launch      finalizeDraw with the verified beacon (owner action, once)
 *
 * Nothing here selects a winner, changes a published value or retries a draw.
 * When a step cannot happen in time the giveaway stops with a clear status and
 * the existing public-cancellation path, never a hidden fallback.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  DomainError,
  bannerDisplaySchema,
  bannerTemplateSchema,
  type BannerDisplay,
  type BannerTemplate,
  type BannerPhase,
  type BannerTemplateInput,
} from '@quantum-race/shared';
import {
  type Db,
  getActiveConfig,
  getEnvironment,
  getSetting,
  setSetting,
  writeAudit,
} from '@quantum-race/database';
import {
  DEMO_REF,
  MIN_CUTOFF_TO_BEACON_MS,
  type SeedVault,
  commitWithPublicEvidence,
  committedRules,
  getCommitment,
  getPrizeClaim,
  getSnapshot,
  lockWithSnapshot,
  getAnnouncements,
  getOfficialResult,
  getRepoPublications,
  manifestPublished,
  pendingRepoArtifact,
  announcementEligible,
  getPublicationDestination,
  pinPublicationDestination,
  recordAnnouncement,
  type PublicationDestination,
  recordRepoPublication,
  type AnnouncementKind,
  type RepoEvidence,
  type RepoKind,
  precommitDraw,
  roundReleaseUnixMs,
} from '@quantum-race/giveaway-engine';
import { createSeason, getSeason, openSeasonWithCarryOver } from '@quantum-race/ticket-engine';
import type { BannerInput } from '@quantum-race/overlay-server';
import type { PublishResult } from './chatbot.js';
import type { PublishJob } from './public-draws.js';

const OWNER = 'owner';
const SYSTEM = 'system';
/** The bot needs time to publish the commitment before the cutoff. */
export const MIN_OPEN_LEAD_MS = 15 * 60_000;
/** A giveaway is scheduled at most this far ahead. */
export const MAX_AHEAD_MS = 120 * 24 * 3_600_000;

export interface SimpleImage {
  id: string;
  width: number;
  height: number;
}

export interface SimplePrize {
  name: string;
  description: string;
  /** Optional, free text (e.g. "45 USD"). Shown only if the owner enables it. */
  value: string;
  /** Optional participation instructions for the banner. */
  instructions: string;
}

export interface SimpleRecord {
  v: 1;
  template: BannerTemplate;
  image: SimpleImage | null;
  logo: SimpleImage | null;
  prize: SimplePrize | null;
  /** The owner switched the announcement on (display mode decides when it shows). */
  bannerVisible: boolean;
  /** When it was switched on: start of a temporary / periodic appearance. */
  shownAt: number | null;
  display: BannerDisplay;
  openedAt: number;
}

const key = (seasonId: number) => `giveaway.simple.${seasonId}`;

export function getSimple(db: Db, seasonId: number): SimpleRecord | null {
  const r = getSetting<Partial<SimpleRecord> & { v?: number }>(db, key(seasonId));
  if (!r || r.v !== 1) return null;
  return {
    v: 1,
    template: bannerTemplateSchema.parse(r.template ?? {}),
    image: r.image ?? null,
    logo: r.logo ?? null,
    prize: r.prize ?? null,
    bannerVisible: r.bannerVisible ?? false,
    shownAt: r.shownAt ?? r.openedAt ?? null,
    display: bannerDisplaySchema.parse(r.display ?? {}),
    openedAt: r.openedAt ?? 0,
  };
}

/** Latest season opened with the simple workflow (any state), or null. */
export function latestSimpleSeasonId(db: Db): number | null {
  const row = db.$client
    .prepare(
      "SELECT CAST(substr(key, 17) AS INTEGER) AS id FROM application_settings WHERE key LIKE 'giveaway.simple.%' ORDER BY id DESC LIMIT 1",
    )
    .get() as { id: number } | undefined;
  return row ? row.id : null;
}

export function validateDates(
  now: number,
  opensAt: number,
  cutoffAt: number,
  drawAt: number,
): void {
  const bad = (field: 'opening' | 'cutoff' | 'draw', reason: string) =>
    new DomainError('INVALID_DATE', `${field}: ${reason}`, { field, reason });
  for (const [f, v] of [
    ['opening', opensAt],
    ['cutoff', cutoffAt],
    ['draw', drawAt],
  ] as const) {
    if (!Number.isSafeInteger(v)) throw bad(f, 'invalid');
  }
  if (opensAt > now + MAX_AHEAD_MS) throw bad('opening', 'too_far');
  if (cutoffAt < Math.max(now, opensAt) + MIN_OPEN_LEAD_MS) throw bad('cutoff', 'too_soon');
  if (cutoffAt > now + MAX_AHEAD_MS) throw bad('cutoff', 'too_far');
  if (drawAt < cutoffAt + MIN_CUTOFF_TO_BEACON_MS) throw bad('draw', 'before_cutoff');
  if (drawAt > cutoffAt + 7 * 24 * 3_600_000) throw bad('draw', 'too_far');
}

/** The prize text frozen in the season and the draw manifest. */
export function prizeSummary(p: SimplePrize): string {
  const parts = [p.name.trim()];
  if (p.description.trim()) parts.push(p.description.trim());
  let s = parts.join(' — ');
  if (p.value.trim()) s += ` (${p.value.trim()})`;
  return s.slice(0, 500);
}

export interface OpenSimpleInput {
  name: string;
  prize: SimplePrize;
  /** Opening time; at most one minute ahead means "now". */
  opensAt: number;
  cutoffAt: number;
  drawAt: number;
  template: BannerTemplateInput;
  image: SimpleImage | null;
  logo?: SimpleImage | null;
  display?: Partial<BannerDisplay>;
}

function checkLength(field: string, v: string, min: number, max: number): string {
  const t = v.trim();
  if (t.length < min || t.length > max) {
    throw new DomainError('INVALID_ARGUMENT', `${field}: length`, { field });
  }
  return t;
}

/** A giveaway (open or scheduled) that blocks opening another one. */
export function busyGiveaway(db: Db): { id: number; name: string; state: string } | null {
  const rows = db.$client
    .prepare(
      "SELECT id, name, state FROM giveaway_seasons WHERE state IN ('OPEN','ENTRIES_LOCKED','DRAW_COMMITTED','DRAFT') ORDER BY id DESC",
    )
    .all() as Array<{ id: number; name: string; state: string }>;
  return rows.find((r) => r.state !== 'DRAFT' || getSimple(db, r.id) !== null) ?? null;
}

/**
 * «Abrir sorteo». Opening now: the season opens and the commitment is made at
 * once. Opening later: the giveaway waits as scheduled (DRAFT) and the
 * autopilot opens it at its opening time.
 */
export function openSimpleGiveaway(db: Db, vault: SeedVault, input: OpenSimpleInput, now: number) {
  const name = checkLength('name', input.name, 1, 80);
  const prize: SimplePrize = {
    name: checkLength('prizeName', input.prize.name, 1, 120),
    description: checkLength('description', input.prize.description, 0, 400),
    value: checkLength('value', input.prize.value, 0, 40),
    instructions: checkLength('instructions', input.prize.instructions, 0, 160),
  };
  const opensNow = input.opensAt <= now + 60_000;
  const opensAt = opensNow ? now : input.opensAt;
  validateDates(now, opensAt, input.cutoffAt, input.drawAt);
  const template = bannerTemplateSchema.parse(input.template);
  const display = bannerDisplaySchema.parse(input.display ?? {});
  // Review S4: one atomic unit. Season, metadata, audit, opening (with its
  // carry-over) and commitment all happen, or nothing does (nested savepoints).
  return db.$client.transaction(() => {
    if (busyGiveaway(db))
      throw new DomainError('GIVEAWAY_RUNNING', 'a giveaway is already running');

    const config = getActiveConfig(db, now);
    const season = createSeason(db, {
      name,
      opensAt,
      closesAt: input.cutoffAt,
      drawAt: input.drawAt,
      timezone: config.timezone,
      prizeSummary: prizeSummary(prize),
      actor: OWNER,
      at: now,
    });
    const record: SimpleRecord = {
      v: 1,
      template,
      image: input.image,
      logo: input.logo ?? null,
      prize,
      bannerVisible: true,
      shownAt: now,
      display,
      openedAt: now,
    };
    setSetting(db, key(season.id), record, now);
    writeAudit(db, {
      action: 'giveaway.simple_opened',
      actor: OWNER,
      targetType: 'season',
      targetId: String(season.id),
      payload: {
        name,
        prize: prizeSummary(prize),
        opensAt,
        cutoffAt: input.cutoffAt,
        drawAt: input.drawAt,
        scheduled: !opensNow,
        imageId: input.image?.id ?? null,
      },
      at: now,
    });
    if (opensNow) openNow(db, vault, season.id, OWNER, now);
    return getSeason(db, season.id);
  })();
}

/** DRAFT → OPEN + commitment (owner at opening, or the autopilot at the opening time). */
function openNow(db: Db, vault: SeedVault, seasonId: number, actor: string, at: number) {
  // Atomic: never an OPEN season whose commitment failed (review S4).
  db.$client.transaction(() => {
    openSeasonWithCarryOver(db, seasonId, actor, at);
    precommitDraw(db, vault, { seasonId, actor, at });
  })();
}

/** Cosmetic banner changes (template, logo, display, visibility). Never prize, dates or rules. */
export function updateBanner(
  db: Db,
  seasonId: number,
  change: {
    template?: BannerTemplateInput;
    visible?: boolean;
    display?: Partial<BannerDisplay>;
    logo?: SimpleImage | null;
  },
  now: number,
): SimpleRecord {
  const r = getSimple(db, seasonId);
  if (!r) throw new DomainError('NOT_FOUND', 'not a simple giveaway');
  const next: SimpleRecord = {
    ...r,
    ...(change.template ? { template: bannerTemplateSchema.parse(change.template) } : {}),
    ...(change.display
      ? { display: bannerDisplaySchema.parse({ ...r.display, ...change.display }), shownAt: now }
      : {}),
    ...(change.logo !== undefined ? { logo: change.logo } : {}),
    ...(change.visible !== undefined
      ? { bannerVisible: change.visible, shownAt: change.visible ? now : r.shownAt }
      : {}),
  };
  setSetting(db, key(seasonId), next, now);
  writeAudit(db, {
    action: 'giveaway.banner_changed',
    actor: OWNER,
    targetType: 'season',
    targetId: String(seasonId),
    payload: {
      template: change.template ? true : undefined,
      visible: change.visible,
      display: change.display ? next.display : undefined,
      logo: change.logo !== undefined ? (change.logo?.id ?? null) : undefined,
    },
    at: now,
  });
  return next;
}

/**
 * Whether the announcement is on screen at `now`, and when it next changes.
 * Presentation only: it never touches participation or rewards.
 */
export function bannerSchedule(
  r: Pick<SimpleRecord, 'bannerVisible' | 'shownAt' | 'display'>,
  now: number,
): { showing: boolean; nextChangeAt: number | null } {
  if (!r.bannerVisible) return { showing: false, nextChangeAt: null };
  const start = r.shownAt ?? now;
  const on = r.display.seconds * 1000;
  if (r.display.mode === 'permanent') return { showing: true, nextChangeAt: null };
  if (r.display.mode === 'temporary') {
    return now < start + on
      ? { showing: true, nextChangeAt: start + on }
      : { showing: false, nextChangeAt: null };
  }
  const every = Math.max(r.display.everyMinutes * 60_000, on + 1000);
  const into = (((now - start) % every) + every) % every;
  return into < on
    ? { showing: true, nextChangeAt: now - into + on }
    : { showing: false, nextChangeAt: now - into + every };
}

// ---------------------------------------------------------------------------
// Saved banner templates (reusable across giveaways)
// ---------------------------------------------------------------------------

export interface SavedTemplate {
  id: string;
  name: string;
  template: BannerTemplate;
  savedAt: number;
}
const TEMPLATES = 'giveaway.templates';
const MAX_TEMPLATES = 40;

export function listTemplates(db: Db): SavedTemplate[] {
  const list = getSetting<SavedTemplate[]>(db, TEMPLATES) ?? [];
  return list.flatMap((t) => {
    const parsed = bannerTemplateSchema.safeParse(t.template);
    return parsed.success ? [{ ...t, template: parsed.data }] : [];
  });
}

export function saveTemplate(
  db: Db,
  input: { id?: string; name: string; template: BannerTemplateInput },
  now: number,
): SavedTemplate[] {
  const name = checkLength('templateName', input.name, 1, 40);
  const template = bannerTemplateSchema.parse(input.template);
  const list = listTemplates(db);
  const at = input.id ? list.findIndex((t) => t.id === input.id) : -1;
  if (input.id && at < 0) throw new DomainError('NOT_FOUND', 'template not found');
  if (at < 0 && list.length >= MAX_TEMPLATES) {
    throw new DomainError('OUT_OF_RANGE', 'too many saved templates');
  }
  const entry: SavedTemplate = { id: input.id ?? randomUUID(), name, template, savedAt: now };
  if (at >= 0) list[at] = entry;
  else list.push(entry);
  setSetting(db, TEMPLATES, list, now);
  return list;
}

export function deleteTemplate(db: Db, id: string, now: number): SavedTemplate[] {
  const list = listTemplates(db).filter((t) => t.id !== id);
  setSetting(db, TEMPLATES, list, now);
  return list;
}

// ---------------------------------------------------------------------------
// Closing entries by hand (same operation as the automatic cutoff)
// ---------------------------------------------------------------------------

/**
 * «Cerrar participaciones». Only at or after the PUBLISHED closing time: closing
 * earlier would change the published rules, so it is refused. In production the
 * commitment must have been published in time, as for the automatic close.
 */
export function closeEntries(db: Db, seasonId: number, now: number) {
  const s = getSeason(db, seasonId);
  if (s.state !== 'OPEN') throw new DomainError('INVALID_STATE_TRANSITION', `season is ${s.state}`);
  if (now < s.closesAt) {
    throw new DomainError('ENTRIES_STILL_OPEN', 'the published closing time has not arrived', {
      closesAt: s.closesAt,
    });
  }
  if (!manifestPublished(db, seasonId)) {
    throw new DomainError('PUBLICATION_MISSING', 'the manifest was not published');
  }
  lockWithSnapshot(db, { seasonId, actor: OWNER, at: now });
  return getSeason(db, seasonId);
}

// ---------------------------------------------------------------------------
// Participants (public: Twitch login, display name, tickets — never ids or QP)
// ---------------------------------------------------------------------------

export interface RosterRow {
  login: string;
  displayName: string;
  tickets: number;
  drawTickets: number;
}

export interface Roster {
  seasonId: number;
  frozen: boolean;
  cap: number | null;
  participants: number;
  totalDrawTickets: string;
  rows: RosterRow[];
}

/** The draw cap fixed in the commitment, or the rules in force if there is none yet. */
function capFor(db: Db, seasonId: number, now: number): number | null {
  const c = getCommitment(db, seasonId);
  const rules = c ? committedRules(c.manifestJson) : null;
  if (rules) return rules.drawCap === null ? null : Number(rules.drawCap);
  return getActiveConfig(db, now).tickets.maxTicketsPerSeason;
}

export function roster(db: Db, seasonId: number, now: number): Roster {
  const snap = getSnapshot(db, seasonId);
  if (snap) {
    // Frozen: the immutable weights of the snapshot (what enters the draw), next to the
    // season balance (unchanged after the lock), under the frozen Twitch login.
    const rows = db.$client
      .prepare(
        `SELECT e.name AS login, COALESCE(u.display_name, e.name) AS displayName, e.weight AS w,
                COALESCE(b.tickets, e.weight) AS tickets
           FROM giveaway_snapshot_entries e
           LEFT JOIN users u ON u.id = e.user_id
           LEFT JOIN ticket_balances b ON b.user_id = e.user_id AND b.season_id = ?
          WHERE e.draw_id = ? ORDER BY e.weight DESC, e.name ASC`,
      )
      .all(seasonId, snap.drawId) as Array<{
      login: string;
      displayName: string;
      w: number;
      tickets: number;
    }>;
    return {
      seasonId,
      frozen: true,
      cap: capFor(db, seasonId, now),
      participants: snap.participantCount,
      totalDrawTickets: snap.totalTickets,
      rows: rows.map((r) => ({
        login: r.login,
        displayName: r.displayName,
        tickets: r.tickets,
        drawTickets: r.w,
      })),
    };
  }
  const cap = capFor(db, seasonId, now);
  const rows = db.$client
    .prepare(
      `SELECT u.login AS login, u.display_name AS displayName, b.tickets AS tickets
         FROM ticket_balances b JOIN users u ON u.id = b.user_id
        WHERE b.season_id = ? AND b.tickets > 0 ORDER BY b.tickets DESC, u.login ASC`,
    )
    .all(seasonId) as Array<{ login: string; displayName: string; tickets: number }>;
  let total = 0n;
  const out = rows.map((r) => {
    const drawTickets = cap === null ? r.tickets : Math.min(r.tickets, cap);
    total += BigInt(drawTickets);
    return { login: r.login, displayName: r.displayName, tickets: r.tickets, drawTickets };
  });
  return {
    seasonId,
    frozen: false,
    cap,
    participants: out.length,
    totalDrawTickets: total.toString(),
    rows: out,
  };
}

/** Winning chance in percent with two decimals, from integer weights ("12.34"). */
export function chancePct(drawTickets: number, total: string): string {
  const t = BigInt(total);
  if (t === 0n) return '0.00';
  const bp = (BigInt(drawTickets) * 10_000n) / t;
  return `${bp / 100n}.${String(bp % 100n).padStart(2, '0')}`;
}

/** Public JSON list (no ids, QP or contacts). */
export function rosterJson(db: Db, r: Roster) {
  const s = getSeason(db, r.seasonId);
  return {
    giveaway: s.name,
    frozen: r.frozen,
    participants: r.participants,
    totalDrawTickets: r.totalDrawTickets,
    rows: r.rows.map((x) => ({
      login: x.login,
      displayName: x.displayName,
      tickets: x.tickets,
      drawTickets: x.drawTickets,
      chance: chancePct(x.drawTickets, r.totalDrawTickets),
    })),
  };
}

/** Public CSV (login, name, tickets, draw tickets). Cells are neutralised for spreadsheets. */
export function rosterCsv(r: Roster): string {
  const cell = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const lines = ['login,name,season_tickets,draw_tickets'];
  for (const x of r.rows) {
    lines.push(
      [cell(x.login), cell(x.displayName), String(x.tickets), String(x.drawTickets)].join(','),
    );
  }
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// OBS banner input (sanitized)
// ---------------------------------------------------------------------------

/** User-facing phase of a season (no technical state names). */
export function phaseOf(state: string): BannerPhase | null {
  return state === 'DRAFT'
    ? 'scheduled'
    : state === 'OPEN'
      ? 'open'
      : state === 'ENTRIES_LOCKED'
        ? 'closed'
        : state === 'DRAW_COMMITTED'
          ? 'ready'
          : state === 'CANCELLED'
            ? 'cancelled'
            : 'drawn';
}

export function bannerInput(db: Db, now: number): BannerInput | null {
  const id = latestSimpleSeasonId(db);
  if (id === null) return null;
  const r = getSimple(db, id);
  if (!r) return null;
  const s = getSeason(db, id);
  const totals = s.state === 'DRAFT' ? null : roster(db, id, now);
  const prize = r.prize ?? {
    name: s.prizeSummary ?? '',
    description: '',
    value: '',
    instructions: '',
  };
  return {
    visible: bannerSchedule(r, now).showing,
    mode: getEnvironment(db),
    phase: phaseOf(s.state),
    name: r.template.headline || s.name,
    prize: prize.name,
    description: prize.description,
    value: prize.value,
    instructions: prize.instructions,
    timezone: s.timezone,
    opensAt: s.opensAt,
    cutoffAt: s.closesAt,
    drawAt: s.drawAt,
    participants: totals?.participants ?? 0,
    totalTickets: totals?.totalDrawTickets ?? '0',
    imageId: r.image?.id ?? null,
    logoId: r.logo?.id ?? null,
    template: r.template,
  };
}

// ---------------------------------------------------------------------------
// Autopilot: the internal steps, run every few seconds while the app is open
// ---------------------------------------------------------------------------

export type AutopilotNote =
  | 'ok'
  | 'waiting_bot' // production: the bot must be connected to announce in chat (not blocking)
  | 'publish_failed' // the public repository refused or failed; retried
  | 'repo_not_configured' // production: the public verification repository is not set up
  | 'commitment_late' // the cutoff passed without the public manifest
  | 'too_late' // the beacon round passed before entries could be prepared
  | 'opening_missed' // the app was closed through the scheduled opening and the cutoff
  | 'error';

export interface AnnouncementVars {
  name: string;
  prize: string;
  cutoffAt: number;
  drawAt: number;
  url: string;
  participants: number;
  tickets: string;
  winner: string;
}

export interface AutopilotDeps {
  /** Runs DB work in the main serial queue; null if the database changed meanwhile. */
  run<T>(work: (db: Db) => T): Promise<T | null>;
  /**
   * The destination the configured repository would use now (production with
   * a configured repository), or null. Pinned per draw before the first
   * external attempt (review H2).
   */
  repoDestination: () => PublicationDestination | null;
  /** Bot authorization scope now (null without a bot) — bound at preparation (S3). */
  chatScope: () => string | null;
  /**
   * Publishes one file to the public repository (production), or null if not
   * set up. `stillDue` is the fence: it must hold (synchronously, on the same
   * database) before the write and after every await (review G3).
   */
  publishRepo:
    | ((
        job: PublishJob & { seasonId: number },
        stillDue: (db: Db) => boolean,
      ) => Promise<{ url: string; evidence: RepoEvidence }>)
    | null;
  /**
   * Posts a chat message prepared for `intent` (review S3): the bot scope seen
   * at preparation must still be the current one, and `stillValid` must hold
   * on the same database right before dispatch.
   */
  publish: (
    text: string,
    intent: { scope: string; stillValid: (db: Db) => boolean },
  ) => Promise<PublishResult>;
  /** Readable announcement text (localised by the caller). */
  text(kind: AnnouncementKind, vars: AnnouncementVars): string;
  /** Public folder link for a published file. */
  folderLink(url: string): string;
  vault: SeedVault;
  now(): number;
}

export interface AutopilotReport {
  seasonId: number | null;
  note: AutopilotNote;
  detail?: string;
  /** Older draws with public records still to publish (review H3). */
  backlog?: Array<{ seasonId: number; kind: RepoKind; failure: string | null; retryAt: number }>;
}

const DEADLINE_NOTE: Partial<Record<RepoKind, AutopilotNote>> = {
  repo_manifest: 'commitment_late',
  repo_snapshot: 'too_late',
};

/** One pass. Safe to call often: every step is idempotent and time-checked. */
/**
 * One autopilot pass: first the newest giveaway's deadline-critical work, then
 * a fair pass over older draws' records still due (review H3). The outbox
 * never waits behind a scheduled draft or a failing active step.
 */
export async function autopilotStep(deps: AutopilotDeps): Promise<AutopilotReport> {
  let report: AutopilotReport;
  try {
    report = await activeStep(deps);
  } finally {
    // Even when the active step failed, older draws still make progress.
    await outboxStep(deps).catch(() => undefined);
  }
  const backlog = await outboxBacklog(deps);
  return backlog.length ? { ...report, backlog } : report;
}

async function activeStep(deps: AutopilotDeps): Promise<AutopilotReport> {
  let seasonId: number | null = null;
  let note: AutopilotNote = 'ok';
  let detail: string | undefined;
  for (let pass = 0; pass < 8; pass++) {
    const view = await deps.run((db) => {
      const id = latestSimpleSeasonId(db);
      if (id === null) return null;
      const s = getSeason(db, id);
      const c = getCommitment(db, id);
      const repo = getRepoPublications(db, id);
      const totals = s.state === 'DRAFT' ? null : roster(db, id, deps.now());
      const r = getSimple(db, id);
      return {
        id,
        state: s.state,
        name: s.name,
        prize: r?.prize?.name ?? s.prizeSummary ?? '',
        opensAt: s.opensAt,
        cutoff: s.closesAt,
        drawAt: s.drawAt,
        env: getEnvironment(db),
        hasCommitment: !!c,
        release: c ? Number(roundReleaseUnixMs(BigInt(c.targetRound))) : null,
        due: pendingRepoArtifact(db, id),
        manifestPub: manifestPublished(db, id),
        snapshotPub: getRepoPublications(db, id).some((p) => p.kind === 'repo_snapshot'),
        repo,
        drawId: c?.drawId ?? '',
        announced: getAnnouncements(db, id),
        participants: totals?.participants ?? 0,
        tickets: totals?.totalDrawTickets ?? '0',
        winner: getOfficialResult(db, id)?.winnerName ?? '',
      };
    });
    if (!view) return { seasonId, note };
    seasonId = view.id;
    const now = deps.now();

    // 0. A scheduled giveaway opens at its opening time (never after its cutoff).
    if (view.state === 'DRAFT') {
      if (now < view.opensAt) return { seasonId, note };
      if (now >= view.cutoff - MIN_CUTOFF_TO_BEACON_MS) return { seasonId, note: 'opening_missed' };
      await deps.run((db) => openNow(db, deps.vault, view.id, SYSTEM, deps.now()));
      continue;
    }
    // 1. Commitment (normally made at opening).
    if (view.state === 'OPEN' && !view.hasCommitment) {
      if (now >= view.cutoff) return { seasonId, note: 'commitment_late' };
      await deps.run((db) =>
        precommitDraw(db, deps.vault, { seasonId: view.id, actor: SYSTEM, at: deps.now() }),
      );
      continue;
    }
    if (
      view.release !== null &&
      now >= view.release &&
      (view.state === 'OPEN' || view.state === 'ENTRIES_LOCKED')
    ) {
      return { seasonId, note: 'too_late' };
    }
    // 2. The public record due now (manifest, snapshot, verification, result, receipts, cancellation).
    if (view.due) {
      const deadline =
        view.due.kind === 'repo_manifest'
          ? view.cutoff
          : view.due.kind === 'repo_snapshot'
            ? (view.release ?? 0)
            : Infinity;
      if (now >= deadline) return { seasonId, note: DEADLINE_NOTE[view.due.kind] ?? 'too_late' };
      const r = await publishDue(deps, view.id, deadline, view.env);
      if (r === 'done') continue;
      if (r !== 'none')
        return { seasonId, note: r.note, ...(r.detail ? { detail: r.detail } : {}) };
    }
    // 3. Entries close by themselves at the cutoff (only with the public manifest).
    if (view.state === 'OPEN' && now >= view.cutoff) {
      if (!view.manifestPub) return { seasonId, note: 'commitment_late' };
      await deps.run((db) =>
        lockWithSnapshot(db, { seasonId: view.id, actor: SYSTEM, at: deps.now() }),
      );
      continue;
    }
    // 4. Both records public in time → ready to launch.
    if (view.state === 'ENTRIES_LOCKED' && view.manifestPub && view.snapshotPub) {
      await deps.run((db) =>
        commitWithPublicEvidence(db, { seasonId: view.id, actor: SYSTEM, at: deps.now() }),
      );
      continue;
    }
    // 5. Readable chat announcements (production; never blocks the steps above).
    //    Only the one that matches the CURRENT stage is eligible; a missed
    //    earlier one is obsolete and never blocks the later ones (review G4).
    if (view.env === 'production') {
      const pub = (k: RepoKind) => view.repo.find((p) => p.kind === k);
      const stage: [AnnouncementKind, RepoKind] | null =
        view.state === 'OPEN' && now < view.cutoff
          ? ['chat_open', 'repo_manifest']
          : (view.state === 'ENTRIES_LOCKED' || view.state === 'DRAW_COMMITTED') &&
              (view.release === null || now < view.release)
            ? ['chat_closed', 'repo_snapshot']
            : POST_REVEAL.includes(view.state)
              ? ['chat_result', 'repo_result']
              : null;
      const scope = deps.chatScope();
      if (stage && pub(stage[1]) && !view.announced.includes(stage[0]) && !scope) {
        return { seasonId, note: 'waiting_bot' };
      }
      if (stage && scope && pub(stage[1]) && !view.announced.includes(stage[0])) {
        const [kind, repoKind] = stage;
        const drawId = view.drawId;
        const seasonAt = view.id;
        const url = deps.folderLink(pub(repoKind)!.url);
        const text = deps.text(kind, {
          name: view.name,
          prize: view.prize,
          cutoffAt: view.cutoff,
          drawAt: view.drawAt,
          url,
          participants: view.participants,
          tickets: view.tickets,
          winner: view.winner,
        });
        // The link must survive any shortening intact.
        if (text.length <= 500 && text.includes(url)) {
          const res = await deps.publish(text, {
            scope,
            stillValid: (db) =>
              latestSimpleSeasonId(db) === seasonAt &&
              getCommitment(db, seasonAt)?.drawId === drawId &&
              announcementEligible(db, seasonAt, kind, deps.now()),
          });
          if (!res.ok) {
            note = res.reason === 'no_bot' ? 'waiting_bot' : 'publish_failed';
            detail = res.reason;
            return { seasonId, note, ...(detail ? { detail } : {}) };
          }
          await deps.run((db) =>
            recordAnnouncement(db, {
              seasonId: view.id,
              drawId,
              kind,
              ref: res.ref,
              text,
              actor: SYSTEM,
              at: res.at,
            }),
          );
          continue;
        }
      }
    }
    return { seasonId, note };
  }
  return { seasonId, note };
}

const POST_REVEAL = ['WINNER_REVEALED', 'PRIZE_PENDING', 'COMPLETED'];

/**
 * Durable outbox (review H3): every older draw (not the newest giveaway) with
 * a post-reveal or cancellation record still due, oldest first, no history
 * cutoff. Deadlined files of old draws are never published late. The queue is
 * the database itself (what is still due), so it survives restarts; only the
 * retry backoff is kept in memory.
 */
function outboxSeasons(db: Db): Array<{ id: number; kind: RepoKind }> {
  const latest = latestSimpleSeasonId(db);
  const rows = db.$client
    .prepare('SELECT season_id AS id FROM giveaway_commitments ORDER BY season_id ASC')
    .all() as Array<{ id: number }>;
  const out: Array<{ id: number; kind: RepoKind }> = [];
  for (const { id } of rows) {
    if (id === latest) continue;
    try {
      const due = pendingRepoArtifact(db, id);
      if (due && due.kind !== 'repo_manifest' && due.kind !== 'repo_snapshot') {
        out.push({ id, kind: due.kind });
      }
    } catch {
      out.push({ id, kind: 'repo_result' }); // broken record: listed in the backlog, retried
    }
  }
  return out;
}

const OUTBOX_MIN_MS = 30_000;
const OUTBOX_MAX_MS = 60 * 60_000;
/** Per-draw retry state (in memory; the due records themselves are durable). */
const outboxRetry = new Map<number, { failures: number; retryAt: number; failure: string }>();

/** Publish at most one due record per older draw, skipping those backing off. */
async function outboxStep(deps: AutopilotDeps): Promise<void> {
  const head = await deps.run((db) => ({ env: getEnvironment(db), queue: outboxSeasons(db) }));
  if (!head) return;
  for (const { id } of head.queue) {
    const now = deps.now();
    const st = outboxRetry.get(id);
    if (st && now < st.retryAt) continue;
    const r: DueResult = await publishDue(deps, id, Infinity, head.env).catch((e: unknown) => ({
      note: 'error' as AutopilotNote,
      detail: (e as { code?: string }).code ?? 'error',
    }));
    if (r === 'done' || r === 'none') {
      outboxRetry.delete(id);
      continue;
    }
    const failures = (st?.failures ?? 0) + 1;
    outboxRetry.set(id, {
      failures,
      retryAt: now + Math.min(OUTBOX_MAX_MS, OUTBOX_MIN_MS * 2 ** (failures - 1)),
      failure: r.detail ?? r.note,
    });
  }
}

async function outboxBacklog(
  deps: AutopilotDeps,
): Promise<NonNullable<AutopilotReport['backlog']>> {
  const queue = (await deps.run((db) => outboxSeasons(db))) ?? [];
  return queue.map(({ id, kind }) => {
    const st = outboxRetry.get(id);
    return { seasonId: id, kind, failure: st?.failure ?? null, retryAt: st?.retryAt ?? 0 };
  });
}

/** TEST-ONLY: forget the in-memory retry state between tests. */
export function resetOutboxForTests(): void {
  outboxRetry.clear();
}

/** Same file still due, with the same bytes (fence for external writes). */
function stillDueFn(seasonId: number, kind: RepoKind, sha: string) {
  return (db: Db) => {
    try {
      const d = pendingRepoArtifact(db, seasonId);
      return !!d && d.kind === kind && createHash('sha256').update(d.bytes).digest('hex') === sha;
    } catch {
      return false;
    }
  };
}

type DueResult = 'done' | 'none' | { note: AutopilotNote; detail?: string };

/** Publish (or, in DEMO, mark) the next due record of one season. */
async function publishDue(
  deps: AutopilotDeps,
  seasonId: number,
  deadline: number,
  env: string,
): Promise<DueResult> {
  const job = await deps.run((db) => {
    const due = pendingRepoArtifact(db, seasonId);
    if (!due) return null;
    const c = getCommitment(db, seasonId)!;
    // Review H2: the draw's destination is pinned in the database BEFORE the
    // first external attempt, so an uncertain write can never be followed by
    // files in another repository (even after a restart or a new setup).
    const prod = getEnvironment(db) === 'production';
    let pin = prod ? getPublicationDestination(db, seasonId) : null;
    if (!pin && prod && deps.publishRepo) {
      const dest = deps.repoDestination();
      if (dest) {
        pin = pinPublicationDestination(db, {
          seasonId,
          destination: dest,
          actor: SYSTEM,
          at: deps.now(),
        });
      }
    }
    return { due, drawId: c.drawId, pin };
  });
  if (!job) return 'none';
  const { due } = job;
  if (env === 'demo') {
    await deps.run((db) =>
      recordRepoPublication(db, {
        seasonId,
        kind: due.kind,
        url: DEMO_REF,
        evidence: null,
        actor: SYSTEM,
        at: deps.now(),
      }),
    );
    return 'done';
  }
  if (!deps.publishRepo || !job.pin) return { note: 'repo_not_configured' };
  const deadlined = due.kind === 'repo_manifest' || due.kind === 'repo_snapshot';
  let res: { url: string; evidence: RepoEvidence };
  try {
    res = await deps.publishRepo(
      {
        seasonId,
        drawId: job.drawId,
        kind: due.kind,
        path: due.path,
        bytes: due.bytes,
        message: `QUANTUM RACE: ${due.path}`,
        deadlineAt: deadline,
        pin: job.pin,
        timestampsRequired: deadlined,
      },
      stillDueFn(seasonId, due.kind, createHash('sha256').update(due.bytes).digest('hex')),
    );
  } catch (e) {
    const reason = (e as { reason?: string }).reason;
    return { note: 'publish_failed', detail: reason ?? 'provider' };
  }
  await deps.run((db) =>
    recordRepoPublication(db, {
      seasonId,
      kind: due.kind,
      url: res.url,
      evidence: res.evidence,
      actor: SYSTEM,
      at: deps.now(),
    }),
  );
  return 'done';
}

// ---------------------------------------------------------------------------
// History and calendar
// ---------------------------------------------------------------------------

function seasonsForHistory(db: Db) {
  return (
    db.$client
      .prepare('SELECT id, state FROM giveaway_seasons ORDER BY id DESC LIMIT 120')
      .all() as Array<{ id: number; state: string }>
  ).filter((r) => r.state !== 'DRAFT' || getSimple(db, r.id) !== null);
}

export function history(db: Db, now: number) {
  return seasonsForHistory(db).map(({ id }) => {
    const s = getSeason(db, id);
    const r = getSimple(db, id);
    const totals = s.state === 'DRAFT' ? null : roster(db, id, now);
    const winner = db.$client
      .prepare('SELECT winner_name AS w FROM giveaway_draws WHERE season_id = ?')
      .get(id) as { w: string } | undefined;
    const claim = getPrizeClaim(db, id);
    const current = claim ? claim.candidates[claim.currentRank - 1] : undefined;
    return {
      seasonId: id,
      name: s.name,
      prize: r?.prize?.name ?? s.prizeSummary ?? '',
      phase: phaseOf(s.state)!,
      imageId: r?.image?.id ?? null,
      opensAt: s.opensAt,
      drawAt: s.drawAt,
      participants: totals?.participants ?? 0,
      totalTickets: totals?.totalDrawTickets ?? '0',
      winner: winner?.w ?? null,
      reserves: claim ? claim.candidates.slice(1).map((c) => c.name) : [],
      recipient: claim?.status === 'delivered' ? (current?.name ?? null) : null,
      prizeStatus: (claim?.status ?? null) as
        'pending' | 'contacted' | 'delivered' | 'forfeited' | null,
      template: r?.template ?? null,
      redraws: 0, // ADR-0016 §4 later redraw: not implemented yet
    };
  });
}

export function calendar(db: Db, from: number, to: number) {
  const events: Array<{
    seasonId: number;
    name: string;
    kind: 'opening' | 'cutoff' | 'draw' | 'claimDeadline';
    at: number;
    phase: BannerPhase;
  }> = [];
  for (const { id } of seasonsForHistory(db)) {
    const s = getSeason(db, id);
    const phase = phaseOf(s.state)!;
    const add = (kind: (typeof events)[number]['kind'], at: number | null | undefined) => {
      if (at !== null && at !== undefined && at >= from && at < to) {
        events.push({ seasonId: id, name: s.name, kind, at, phase });
      }
    };
    add('opening', s.opensAt);
    add('cutoff', s.closesAt);
    add('draw', s.drawAt);
    const claim = getPrizeClaim(db, id);
    if (claim && (claim.status === 'pending' || claim.status === 'contacted')) {
      add('claimDeadline', claim.claimDeadlineAt);
    }
  }
  return events.sort((a, b) => a.at - b.at);
}

/** For the UI checklist. */
export function manifestPublishedFor(db: Db, seasonId: number): boolean {
  return manifestPublished(db, seasonId);
}
