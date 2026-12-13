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
import { DEFAULT_ALIASES, upgradeCommandAliases } from '@quantum-race/chat-commands';
import { randomUUID } from 'node:crypto';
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
  walletEnabled,
  getSetting,
  setSetting,
  writeAudit,
} from '@quantum-race/database';
import {
  DEMO_REF,
  MIN_CUTOFF_TO_BEACON_MS,
  type SeedVault,
  commitWithChatEvidence,
  cancelDraw,
  committedRules,
  getChatPublications,
  listCancellations,
  getCommitment,
  getPrizeClaim,
  getSnapshot,
  lockWithSnapshot,
  pendingChatText,
  precommitDraw,
  recordChatPublication,
  roundReleaseUnixMs,
} from '@quantum-race/giveaway-engine';
import {
  cancelSeason,
  createSeason,
  getSeason,
  openSeasonWithCarryOver,
  openSeason,
  recoverCancelledTicketsToWallet,
  recoverFinalizedSurplusToWallet,
} from '@quantum-race/ticket-engine';
import type { BannerInput } from '@quantum-race/overlay-server';
import type { PublishResult } from './chatbot.js';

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
const archivedKey = (id: number) => `giveaway.archived.${id}`;
const pausedKey = (id: number) => `giveaway.launchPaused.${id}`;

export function isGiveawayArchived(db: Db, id: number): boolean {
  return getSetting<boolean>(db, archivedKey(id)) === true;
}

export function isGiveawayLaunchPaused(db: Db, id: number): boolean {
  return getSetting<boolean>(db, pausedKey(id)) === true;
}

/** Pause launch only: published entry deadlines and commitments remain immutable. */
export function setGiveawayLaunchPaused(
  db: Db,
  id: number,
  paused: boolean,
  reason: string,
  now: number,
) {
  return db.$client.transaction(() => {
    const s = getSeason(db, id);
    const note = checkLength('reason', reason, 3, 500);
    if (!getSimple(db, id) || !['OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED'].includes(s.state)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'giveaway cannot be paused');
    }
    if (isGiveawayLaunchPaused(db, id) === paused) return;
    setSetting(db, pausedKey(id), paused, now);
    writeAudit(db, {
      action: paused ? 'giveaway.launch_paused' : 'giveaway.launch_resumed',
      actor: OWNER,
      targetType: 'season',
      targetId: String(id),
      payload: { reason: note },
      at: now,
    });
  })();
}

/** Remove from operational views, never erase the financial or public evidence. */
export function archiveCancelledGiveaway(db: Db, id: number, reason: string, now: number) {
  return db.$client.transaction(() => {
    const s = getSeason(db, id);
    const note = checkLength('reason', reason, 3, 500);
    if (s.state !== 'CANCELLED' || !getSimple(db, id)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'only cancelled giveaways can be archived');
    }
    if (isGiveawayArchived(db, id)) return;
    setSetting(db, archivedKey(id), true, now);
    writeAudit(db, {
      action: 'giveaway.archived',
      actor: OWNER,
      targetType: 'season',
      targetId: String(id),
      payload: { reason: note },
      at: now,
    });
  })();
}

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
  const rows = db.$client
    .prepare(
      "SELECT CAST(substr(key, 17) AS INTEGER) AS id FROM application_settings WHERE key LIKE 'giveaway.simple.%' ORDER BY id DESC",
    )
    .all() as Array<{ id: number }>;
  const row = rows.find((r) => !isGiveawayArchived(db, r.id));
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
    if (walletEnabled(db)) {
      // Recover historical entitlements into free wallets, not into the new
      // draw. Existing legacy transfers are deducted by the recovery engine.
      const histories = db.$client
        .prepare(
          "SELECT id, state FROM giveaway_seasons WHERE id <> ? AND state IN ('CANCELLED', 'DRAW_FINALIZED', 'RACING', 'WINNER_REVEALED', 'PRIZE_PENDING', 'COMPLETED') ORDER BY id",
        )
        .all(seasonId) as Array<{ id: number; state: string }>;
      for (const history of histories) {
        if (history.state === 'CANCELLED') recoverCancelledTicketsToWallet(db, history.id, at);
        else recoverFinalizedSurplusToWallet(db, history.id, at);
      }
      openSeason(db, seasonId, actor, at);
    } else {
      openSeasonWithCarryOver(db, seasonId, actor, at);
    }
    precommitDraw(db, vault, { seasonId, actor, at, walletPilot: walletEnabled(db) });
  })();
}

/** Only unpublished DRAFT dates may change in place. Committed draws are immutable. */
export function rescheduleScheduled(
  db: Db,
  seasonId: number,
  dates: { opensAt: number; cutoffAt: number; drawAt: number },
  reason: string,
  now: number,
) {
  return db.$client.transaction(() => {
    const s = getSeason(db, seasonId);
    if (!getSimple(db, seasonId) || s.state !== 'DRAFT' || getCommitment(db, seasonId)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'only scheduled drafts can be rescheduled');
    }
    const note = checkLength('reason', reason, 3, 500);
    if (dates.opensAt <= now + 60_000) {
      throw new DomainError('INVALID_DATE', 'opening must be in the future');
    }
    validateDates(now, dates.opensAt, dates.cutoffAt, dates.drawAt);
    const changed = db.$client
      .prepare(
        "UPDATE giveaway_seasons SET opens_at = ?, closes_at = ?, draw_at = ?, updated_at = ? WHERE id = ? AND state = 'DRAFT'",
      )
      .run(dates.opensAt, dates.cutoffAt, dates.drawAt, now, seasonId);
    if (changed.changes !== 1) throw new DomainError('CONFLICT', 'season changed');
    writeAudit(db, {
      action: 'giveaway.rescheduled',
      actor: OWNER,
      targetType: 'season',
      targetId: String(seasonId),
      payload: {
        before: { opensAt: s.opensAt, cutoffAt: s.closesAt, drawAt: s.drawAt },
        after: dates,
        reason: note,
      },
      at: now,
    });
    return getSeason(db, seasonId);
  })();
}

export function cancelScheduled(db: Db, seasonId: number, reason: string, now: number) {
  return db.$client.transaction(() => {
    const s = getSeason(db, seasonId);
    if (!getSimple(db, seasonId) || s.state !== 'DRAFT' || getCommitment(db, seasonId)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'only scheduled drafts can be cancelled here',
      );
    }
    const cancelled = cancelSeason(db, seasonId, OWNER, checkLength('reason', reason, 3, 500), now);
    updateBanner(db, seasonId, { visible: false }, now);
    return cancelled;
  })();
}

/** A published commitment is cancelled, never edited. Replacement waits as a new draft. */
export function cancelOrPostponeActive(
  db: Db,
  vault: SeedVault,
  seasonId: number,
  reason: string,
  dates: { opensAt: number; cutoffAt: number; drawAt: number } | null,
  now: number,
) {
  return db.$client.transaction(() => {
    const s = getSeason(db, seasonId);
    const rec = getSimple(db, seasonId);
    if (
      !rec ||
      !getCommitment(db, seasonId) ||
      !['OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED'].includes(s.state)
    ) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'no cancellable active giveaway');
    }
    const note = checkLength('reason', reason, 3, 500);
    if (dates) {
      if (dates.opensAt <= now + 60_000 || dates.opensAt <= s.opensAt) {
        throw new DomainError('INVALID_DATE', 'replacement opening must be in the future');
      }
      validateDates(now, dates.opensAt, dates.cutoffAt, dates.drawAt);
    }
    const cancellation = cancelDraw(db, vault, {
      seasonId,
      reason: 'operator',
      note,
      actor: OWNER,
      at: now,
    });
    updateBanner(db, seasonId, { visible: false }, now);
    if (!dates) return { cancellation, replacementId: null };
    if (busyGiveaway(db)) throw new DomainError('GIVEAWAY_RUNNING', 'another giveaway is running');
    const replacement = createSeason(db, {
      name: s.name,
      prizeSummary: s.prizeSummary ?? undefined,
      rulesText: s.rulesText ?? undefined,
      opensAt: dates.opensAt,
      closesAt: dates.cutoffAt,
      drawAt: dates.drawAt,
      timezone: s.timezone,
      actor: OWNER,
      at: now,
    });
    setSetting(
      db,
      key(replacement.id),
      {
        ...rec,
        openedAt: now,
        shownAt: now,
        bannerVisible: true,
      },
      now,
    );
    writeAudit(db, {
      action: 'giveaway.postponed',
      actor: OWNER,
      targetType: 'season',
      targetId: String(seasonId),
      payload: { replacementId: replacement.id, dates, reason: note },
      at: now,
    });
    return { cancellation, replacementId: replacement.id };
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
  if (!commitmentPublished(db, seasonId)) {
    throw new DomainError('PUBLICATION_MISSING', 'the commitment was not published in chat');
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

export function entryCommands(db: Db) {
  const aliases = upgradeCommandAliases(
    getSetting<unknown>(db, 'chat_command_aliases_v1') ?? DEFAULT_ALIASES,
  );
  return { reserve: aliases.reserve[0]!, release: aliases.release[0]! };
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
    visible: s.state !== 'CANCELLED' && bannerSchedule(r, now).showing,
    mode: getEnvironment(db),
    phase: phaseOf(s.state),
    name: r.template.headline || s.name,
    prize: prize.name,
    description: prize.description,
    value: prize.value,
    instructions: prize.instructions,
    ...(walletEnabled(db) ? { entryCommands: entryCommands(db) } : {}),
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

const ACTIVE = ['OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED'];

export type AutopilotNote =
  | 'ok'
  | 'waiting_bot' // production: the bot must be connected to publish in chat
  | 'publish_failed' // Twitch refused the message; retried
  | 'commitment_late' // the cutoff passed without the published commitment
  | 'too_late' // the beacon round passed before entries could be prepared
  | 'opening_missed' // the app was closed through the scheduled opening and the cutoff
  | 'error';

export interface AutopilotDeps {
  /** Runs DB work in the main serial queue; null if the database changed meanwhile. */
  run<T>(work: (db: Db) => T): Promise<T | null>;
  /** Bot authorization scope now (null without a bot) — bound at preparation (S3). */
  chatScope: () => string | null;
  /**
   * Posts a chat message prepared for `intent` (review S3): the bot scope seen
   * at preparation must still be the current one, and `stillValid` must hold
   * on the same database right before dispatch.
   */
  publish: (
    text: string,
    intent: { scope: string; stillValid: (db: Db) => boolean },
  ) => Promise<PublishResult>;
  vault: SeedVault;
  now(): number;
}

export interface AutopilotReport {
  seasonId: number | null;
  note: AutopilotNote;
  detail?: string;
}

/**
 * One pass. Safe to call often: every step is idempotent and time-checked.
 * Owner decision 2026-12-08: the bot's chat posts (commitment while open,
 * snapshot once locked) are the publication; there is no public repository
 * and no timestamp service. The app does every technical step by itself.
 */
export async function autopilotStep(deps: AutopilotDeps): Promise<AutopilotReport> {
  const note: AutopilotNote = 'ok';
  let seasonId: number | null = null;
  for (let pass = 0; pass < 4; pass++) {
    const view = await deps.run((db) => {
      const id = latestSimpleSeasonId(db);
      if (id === null) return null;
      const s = getSeason(db, id);
      const c = getCommitment(db, id);
      return {
        id,
        state: s.state,
        opensAt: s.opensAt,
        cutoff: s.closesAt,
        env: getEnvironment(db),
        hasWallet: walletEnabled(db),
        drawId: c?.drawId ?? null,
        release: c ? Number(roundReleaseUnixMs(BigInt(c.targetRound))) : null,
        pubs: getChatPublications(db, id).map((p) => p.kind),
        due: pendingChatText(db, id),
      };
    });
    if (!view) return { seasonId, note };
    seasonId = view.id;
    const now = deps.now();
    // 0. A scheduled giveaway opens at its opening time (never after its cutoff).
    if (view.state === 'DRAFT') {
      if (now < view.opensAt) return { seasonId, note: 'ok' };
      if (now >= view.cutoff - MIN_CUTOFF_TO_BEACON_MS) return { seasonId, note: 'opening_missed' };
      // A legacy draft may be cancelled, but must never silently open under
      // rules that cannot be launched. The dashboard explains the wallet requirement.
      if (!view.hasWallet) return { seasonId, note: 'ok' };
      await deps.run((db) => openNow(db, deps.vault, view.id, SYSTEM, deps.now()));
      continue;
    }
    if (!ACTIVE.includes(view.state)) return { seasonId, note: 'ok' };

    // 1. Commitment (normally made at opening).
    if (view.state === 'OPEN' && view.drawId === null) {
      if (now >= view.cutoff) return { seasonId, note: 'commitment_late' };
      await deps.run((db) =>
        precommitDraw(db, deps.vault, {
          seasonId: view.id,
          actor: SYSTEM,
          at: deps.now(),
          walletPilot: view.env === 'demo',
        }),
      );
      continue;
    }
    if (view.release !== null && now >= view.release && view.state !== 'DRAW_COMMITTED') {
      return { seasonId, note: 'too_late' };
    }
    // 2. Publication of the due text (commitment while open, snapshot once locked).
    const timely =
      view.due &&
      (view.due.kind === 'chat_commitment'
        ? now < view.cutoff
        : view.release !== null && now < view.release);
    if (view.due && timely) {
      const { text, kind } = view.due;
      if (view.env === 'demo') {
        await deps.run((db) =>
          recordChatPublication(db, {
            seasonId: view.id,
            kind,
            ref: DEMO_REF,
            text,
            actor: SYSTEM,
            at: deps.now(),
          }),
        );
        continue;
      }
      // Review S3: bound at preparation to the bot scope, season, draw and text.
      const scope = deps.chatScope();
      if (!scope) return { seasonId, note: 'waiting_bot' };
      const seasonAt = view.id;
      const drawId = view.drawId;
      const res = await deps.publish(text, {
        scope,
        stillValid: (db) => {
          if (latestSimpleSeasonId(db) !== seasonAt) return false;
          if (getCommitment(db, seasonAt)?.drawId !== drawId) return false;
          const d = pendingChatText(db, seasonAt);
          return !!d && d.kind === kind && d.text === text;
        },
      });
      if (!res.ok) {
        return {
          seasonId,
          note: res.reason === 'no_bot' ? 'waiting_bot' : 'publish_failed',
          detail: res.reason,
        };
      }
      await deps.run((db) =>
        recordChatPublication(db, {
          seasonId: view.id,
          kind,
          ref: res.ref,
          text,
          actor: SYSTEM,
          at: res.at,
        }),
      );
      continue;
    }
    // 3. Entries close by themselves at the cutoff (only with the commitment published).
    if (view.state === 'OPEN' && now >= view.cutoff) {
      if (!view.pubs.includes('chat_commitment')) return { seasonId, note: 'commitment_late' };
      await deps.run((db) =>
        lockWithSnapshot(db, { seasonId: view.id, actor: SYSTEM, at: deps.now() }),
      );
      continue;
    }
    // 4. Both publications in time → ready to launch.
    if (
      view.state === 'ENTRIES_LOCKED' &&
      view.pubs.includes('chat_commitment') &&
      view.pubs.includes('chat_snapshot')
    ) {
      await deps.run((db) =>
        commitWithChatEvidence(db, { seasonId: view.id, actor: SYSTEM, at: deps.now() }),
      );
      continue;
    }
    return { seasonId, note };
  }
  return { seasonId, note };
}

// ---------------------------------------------------------------------------
// History and calendar
// ---------------------------------------------------------------------------

function seasonsForHistory(db: Db) {
  return (
    db.$client
      .prepare('SELECT id, state FROM giveaway_seasons ORDER BY id DESC LIMIT 120')
      .all() as Array<{ id: number; state: string }>
  ).filter(
    (r) => !isGiveawayArchived(db, r.id) && (r.state !== 'DRAFT' || getSimple(db, r.id) !== null),
  );
}

export function history(db: Db, now: number) {
  const cancelledSeasons = new Set(listCancellations(db).map((c) => c.seasonId));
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
      recipient:
        claim?.status === 'delivered' || claim?.status === 'claimed'
          ? (current?.name ?? null)
          : null,
      // Review D3: a public cancellation record exists for this season.
      cancellationRecord: cancelledSeasons.has(id),
      prizeStatus: (claim?.status ?? null) as
        'pending' | 'contacted' | 'claimed' | 'delivered' | 'forfeited' | null,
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

/** The commitment was posted in chat (production) or recorded (DEMO). */
export function commitmentPublished(db: Db, seasonId: number): boolean {
  return getChatPublications(db, seasonId).some((p) => p.kind === 'chat_commitment');
}
