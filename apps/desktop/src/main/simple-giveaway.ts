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
import { DomainError, bannerTemplateSchema, type BannerTemplate } from '@quantum-race/shared';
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
  commitWithChatEvidence,
  getChatPublications,
  getCommitment,
  getSnapshot,
  lockWithSnapshot,
  pendingChatText,
  precommitDraw,
  recordChatPublication,
  roundReleaseUnixMs,
} from '@quantum-race/giveaway-engine';
import { createSeason, getSeason, openSeasonWithCarryOver } from '@quantum-race/ticket-engine';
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

export interface SimpleRecord {
  v: 1;
  template: BannerTemplate;
  image: SimpleImage | null;
  bannerVisible: boolean;
  openedAt: number;
}

const key = (seasonId: number) => `giveaway.simple.${seasonId}`;

export function getSimple(db: Db, seasonId: number): SimpleRecord | null {
  const r = getSetting<SimpleRecord>(db, key(seasonId));
  if (!r || r.v !== 1) return null;
  return { ...r, template: bannerTemplateSchema.parse(r.template) };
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

const ACTIVE = ['OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED'];

export function validateDates(now: number, cutoffAt: number, drawAt: number): void {
  const bad = (field: 'cutoff' | 'draw', reason: string) =>
    new DomainError('INVALID_DATE', `${field}: ${reason}`, { field, reason });
  if (!Number.isSafeInteger(cutoffAt) || !Number.isSafeInteger(drawAt)) {
    throw bad('cutoff', 'invalid');
  }
  if (cutoffAt < now + MIN_OPEN_LEAD_MS) throw bad('cutoff', 'too_soon');
  if (cutoffAt > now + MAX_AHEAD_MS) throw bad('cutoff', 'too_far');
  if (drawAt < cutoffAt + MIN_CUTOFF_TO_BEACON_MS) throw bad('draw', 'before_cutoff');
  if (drawAt > cutoffAt + 7 * 24 * 3_600_000) throw bad('draw', 'too_far');
}

export interface OpenSimpleInput {
  name: string;
  prize: string;
  cutoffAt: number;
  drawAt: number;
  template: BannerTemplate;
  image: SimpleImage | null;
}

/** «Abrir sorteo»: one owner action, the commitment is made at once. */
export function openSimpleGiveaway(db: Db, vault: SeedVault, input: OpenSimpleInput, now: number) {
  const name = input.name.trim();
  const prize = input.prize.trim();
  if (name.length < 1 || name.length > 80) {
    throw new DomainError('INVALID_ARGUMENT', 'name: length', { field: 'name' });
  }
  if (prize.length < 1 || prize.length > 500) {
    throw new DomainError('INVALID_ARGUMENT', 'prize: length', { field: 'prize' });
  }
  validateDates(now, input.cutoffAt, input.drawAt);
  const template = bannerTemplateSchema.parse(input.template);
  const busy = db.$client
    .prepare(
      `SELECT id FROM giveaway_seasons WHERE state IN (${ACTIVE.map(() => '?').join(',')}) LIMIT 1`,
    )
    .get(...ACTIVE) as { id: number } | undefined;
  if (busy) throw new DomainError('GIVEAWAY_RUNNING', 'a giveaway is already running');

  const config = getActiveConfig(db, now);
  const season = createSeason(db, {
    name,
    opensAt: now,
    closesAt: input.cutoffAt,
    drawAt: input.drawAt,
    timezone: config.timezone,
    prizeSummary: prize,
    actor: OWNER,
    at: now,
  });
  openSeasonWithCarryOver(db, season.id, OWNER, now);
  const record: SimpleRecord = {
    v: 1,
    template,
    image: input.image,
    bannerVisible: true,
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
      prize,
      cutoffAt: input.cutoffAt,
      drawAt: input.drawAt,
      imageId: input.image?.id ?? null,
    },
    at: now,
  });
  // The commitment is made right away (well before the cutoff). If this failed,
  // the autopilot retries it while the cutoff is still ahead.
  precommitDraw(db, vault, { seasonId: season.id, actor: OWNER, at: now });
  return getSeason(db, season.id);
}

/** Cosmetic banner changes (template, visibility). Never prize, dates or rules. */
export function updateBanner(
  db: Db,
  seasonId: number,
  change: { template?: BannerTemplate; visible?: boolean },
  now: number,
): SimpleRecord {
  const r = getSimple(db, seasonId);
  if (!r) throw new DomainError('NOT_FOUND', 'not a simple giveaway');
  const next: SimpleRecord = {
    ...r,
    ...(change.template ? { template: bannerTemplateSchema.parse(change.template) } : {}),
    ...(change.visible !== undefined ? { bannerVisible: change.visible } : {}),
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
    },
    at: now,
  });
  return next;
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

export function roster(db: Db, seasonId: number, now: number): Roster {
  const snap = getSnapshot(db, seasonId);
  if (snap) {
    const rows = db.$client
      .prepare(
        `SELECT e.name AS login, COALESCE(u.display_name, e.name) AS displayName, e.weight AS w
           FROM giveaway_snapshot_entries e LEFT JOIN users u ON u.id = e.user_id
          WHERE e.draw_id = ? ORDER BY e.weight DESC, e.name ASC`,
      )
      .all(snap.drawId) as Array<{ login: string; displayName: string; w: number }>;
    return {
      seasonId,
      frozen: true,
      cap: null,
      participants: snap.participantCount,
      totalDrawTickets: snap.totalTickets,
      rows: rows.map((r) => ({
        login: r.login,
        displayName: r.displayName,
        tickets: r.w,
        drawTickets: r.w,
      })),
    };
  }
  const cap = getActiveConfig(db, now).tickets.maxTicketsPerSeason;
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

/** Public CSV (login, name, tickets, draw tickets). Cells are neutralised for spreadsheets. */
export function rosterCsv(r: Roster): string {
  const cell = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const lines = ['login,name,tickets,draw_tickets'];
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

export function bannerInput(db: Db, now: number): BannerInput | null {
  const id = latestSimpleSeasonId(db);
  if (id === null) return null;
  const r = getSimple(db, id);
  if (!r) return null;
  const s = getSeason(db, id);
  const phase =
    s.state === 'OPEN'
      ? 'open'
      : s.state === 'ENTRIES_LOCKED'
        ? 'closed'
        : s.state === 'DRAW_COMMITTED'
          ? 'ready'
          : s.state === 'CANCELLED'
            ? 'cancelled'
            : s.state === 'DRAFT'
              ? null
              : 'drawn';
  if (phase === null) return null;
  const totals = roster(db, id, now);
  return {
    visible: r.bannerVisible,
    mode: getEnvironment(db),
    phase,
    name: r.template.headline || s.name,
    prize: s.prizeSummary ?? '',
    timezone: s.timezone,
    cutoffAt: s.closesAt,
    drawAt: s.drawAt,
    participants: totals.participants,
    totalTickets: totals.totalDrawTickets,
    imageId: r.image?.id ?? null,
    template: r.template,
  };
}

// ---------------------------------------------------------------------------
// Autopilot: the internal steps, run every few seconds while the app is open
// ---------------------------------------------------------------------------

export type AutopilotNote =
  | 'ok'
  | 'waiting_bot' // production: the bot must be connected to publish
  | 'publish_failed' // Twitch refused or dropped the message; retried
  | 'commitment_late' // the cutoff passed without the published commitment
  | 'too_late' // the beacon round passed before entries could be prepared
  | 'error';

export interface AutopilotDeps {
  /** Runs DB work in the main serial queue; null if the database changed meanwhile. */
  run<T>(work: (db: Db) => T): Promise<T | null>;
  /** Posts in Twitch chat (production) — see ChatBot.publish. */
  publish(text: string): Promise<PublishResult>;
  vault: SeedVault;
  now(): number;
}

export interface AutopilotReport {
  seasonId: number | null;
  note: AutopilotNote;
  detail?: string;
}

/** One pass. Safe to call often: every step is idempotent and time-checked. */
export async function autopilotStep(deps: AutopilotDeps): Promise<AutopilotReport> {
  const note: AutopilotNote = 'ok';
  let seasonId: number | null = null;
  for (let pass = 0; pass < 4; pass++) {
    const view = await deps.run((db) => {
      const id = latestSimpleSeasonId(db);
      if (id === null) return null;
      const s = getSeason(db, id);
      const c = getCommitment(db, id);
      const pubs = getChatPublications(db, id).map((p) => p.kind);
      return {
        id,
        state: s.state,
        cutoff: s.closesAt,
        env: getEnvironment(db),
        hasCommitment: !!c,
        release: c ? Number(roundReleaseUnixMs(BigInt(c.targetRound))) : null,
        pubs,
        due: pendingChatText(db, id),
      };
    });
    if (!view) return { seasonId, note };
    seasonId = view.id;
    const now = deps.now();
    if (!ACTIVE.includes(view.state)) return { seasonId, note: 'ok' };

    // 1. Commitment (normally made at opening).
    if (view.state === 'OPEN' && !view.hasCommitment) {
      if (now >= view.cutoff) return { seasonId, note: 'commitment_late' };
      await deps.run((db) =>
        precommitDraw(db, deps.vault, { seasonId: view.id, actor: SYSTEM, at: deps.now() }),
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
      const text = view.due.text;
      const kind = view.due.kind;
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
      const res = await deps.publish(text);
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
