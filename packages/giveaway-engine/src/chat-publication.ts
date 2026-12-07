/**
 * QR-043 / ADR-0017 (owner decision 2026-12-07): publication evidence posted by
 * the bot in Twitch chat, for the simplified giveaway workflow.
 *
 *   OPEN (precommitted)  ── bot posts the commitment text, before the cutoff ──►  chat_commitment
 *   ENTRIES_LOCKED       ── bot posts the snapshot text, before the beacon   ──►  chat_snapshot
 *   both recorded, still before the beacon round  ── commitWithChatEvidence ──►  DRAW_COMMITTED
 *
 * The texts are built here from the stored commitment and snapshot, and the
 * recorded text must be exactly that, so the chat carries the same values the
 * verification file will reveal later. The draw itself (seed, beacon round,
 * snapshot, selection) is unchanged: this only replaces how publication is
 * evidenced. The URL-based `confirmPublications` stays available.
 *
 * In DEMO there is no chat: evidence is recorded as `demo-local` so the whole
 * flow can be rehearsed; a production database refuses it.
 */
import { and, eq } from 'drizzle-orm';
import { DomainError } from '@quantum-race/shared';
import {
  type Db,
  getEnvironment,
  giveawayPublications,
  giveawaySeasons,
  writeAudit,
} from '@quantum-race/database';
import { getSeason } from '@quantum-race/ticket-engine';
import { roundReleaseUnixMs } from './beacon.js';
import { getCommitment, getSnapshot } from './lifecycle.js';

export type ChatPublicationKind = 'chat_commitment' | 'chat_snapshot';

/** `twitch-chat:<broadcaster id>:<message id>` or, in DEMO only, `demo-local`. */
export const CHAT_REF_RE = /^twitch-chat:[0-9]{1,20}:[A-Za-z0-9_-]{8,128}$/;
export const DEMO_REF = 'demo-local';

/** The exact chat text for the commitment (published before the entry cutoff). */
export function commitmentChatText(c: {
  drawId: string;
  commitment: string;
  targetRound: string;
  manifestHash: string;
  cutoffUnixMs: number;
}): string {
  // Review S1: the seed commitment AND the hash of the full canonical manifest
  // (prize, dates, rules, policies), plus the cutoff in UTC.
  const cutoff = new Date(c.cutoffUnixMs).toISOString().replace('.000Z', 'Z');
  return `QUANTUM RACE · draw ${c.drawId} · commitment SHA-256 ${c.commitment} · manifest SHA-256 ${c.manifestHash} · entries close ${cutoff} · drand quicknet round ${c.targetRound}`;
}

/** The exact chat text for the frozen entry list (published before the beacon round). */
export function snapshotChatText(s: {
  drawId: string;
  snapshotHash: string;
  participantCount: number;
  totalTickets: string;
}): string {
  return `QUANTUM RACE · draw ${s.drawId} · entries closed · snapshot SHA-256 ${s.snapshotHash} · ${s.participantCount} participants · ${s.totalTickets} tickets`;
}

export interface ChatPublication {
  kind: ChatPublicationKind;
  ref: string;
  at: number;
}

export function getChatPublications(db: Db, seasonId: number): ChatPublication[] {
  const c = getCommitment(db, seasonId);
  if (!c) return [];
  return db
    .select()
    .from(giveawayPublications)
    .where(eq(giveawayPublications.drawId, c.drawId))
    .all()
    .filter((p) => p.kind === 'chat_commitment' || p.kind === 'chat_snapshot')
    .map((p) => ({ kind: p.kind as ChatPublicationKind, ref: p.url, at: p.recordedAt }));
}

/** The text the bot must post next for this season, or null if nothing is due. */
export function pendingChatText(
  db: Db,
  seasonId: number,
): { kind: ChatPublicationKind; text: string } | null {
  const season = getSeason(db, seasonId);
  const c = getCommitment(db, seasonId);
  if (!c) return null;
  const done = new Set(getChatPublications(db, seasonId).map((p) => p.kind));
  if (season.state === 'OPEN' && !done.has('chat_commitment')) {
    return { kind: 'chat_commitment', text: commitmentChatText(c) };
  }
  const snap = getSnapshot(db, seasonId);
  if (season.state === 'ENTRIES_LOCKED' && snap && !done.has('chat_snapshot')) {
    return {
      kind: 'chat_snapshot',
      text: snapshotChatText({
        drawId: c.drawId,
        snapshotHash: snap.snapshotHash,
        participantCount: snap.participantCount,
        totalTickets: snap.totalTickets,
      }),
    };
  }
  return null;
}

/**
 * Record that the bot posted `text` (sent at `at`). Idempotent per kind: a
 * second record of the same kind returns the first one. Fails closed when the
 * text differs from the stored values or when it is too late.
 */
export function recordChatPublication(
  db: Db,
  input: {
    seasonId: number;
    kind: ChatPublicationKind;
    ref: string;
    text: string;
    actor: string;
    at: number;
  },
): ChatPublication {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const c = getCommitment(t, input.seasonId);
    if (!c) throw new DomainError('INVALID_STATE_TRANSITION', 'no commitment');
    const existing = getChatPublications(t, input.seasonId).find((p) => p.kind === input.kind);
    if (existing) return existing;
    const env = getEnvironment(t);
    if (env === 'production' ? !CHAT_REF_RE.test(input.ref) : input.ref !== DEMO_REF) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid publication reference');
    }
    const due = pendingChatText(t, input.seasonId);
    if (!due || due.kind !== input.kind || due.text !== input.text) {
      throw new DomainError('INTEGRITY_ERROR', 'the posted text does not match the stored draw');
    }
    if (input.kind === 'chat_commitment' && input.at >= c.cutoffUnixMs) {
      throw new DomainError('SEASON_LOCKED', 'the commitment must be published before the cutoff');
    }
    // Review S2: a publication cannot predate what it publishes.
    const snap = getSnapshot(t, input.seasonId);
    const madeAt = input.kind === 'chat_commitment' ? c.createdAt : (snap?.createdAt ?? Infinity);
    if (!(input.at >= madeAt)) {
      throw new DomainError('INTEGRITY_ERROR', 'publication time before the published record');
    }
    const other = getChatPublications(t, input.seasonId).find((p) => p.kind !== input.kind);
    if (other && other.ref === input.ref && input.ref !== DEMO_REF) {
      throw new DomainError('INTEGRITY_ERROR', 'each publication needs its own message');
    }
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    if (input.at >= release) {
      throw new DomainError('INVALID_ARGUMENT', 'too late: the beacon round is already public');
    }
    t.insert(giveawayPublications)
      .values({
        drawId: c.drawId,
        kind: input.kind,
        url: input.ref,
        recordedAt: input.at,
        actor: input.actor,
      })
      .run();
    writeAudit(t, {
      action: 'draw.published_chat',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: { drawId: c.drawId, kind: input.kind, ref: input.ref, text: input.text },
      at: input.at,
    });
    return { kind: input.kind, ref: input.ref, at: input.at };
  });
}

/** ENTRIES_LOCKED → DRAW_COMMITTED on chat evidence (both texts, before the beacon round). */
export function commitWithChatEvidence(
  db: Db,
  input: { seasonId: number; actor: string; at: number },
) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const c = getCommitment(t, input.seasonId);
    if (!c || !getSnapshot(t, input.seasonId)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'commitment and snapshot are required');
    }
    const pubs = getChatPublications(t, input.seasonId);
    const commitment = pubs.find((p) => p.kind === 'chat_commitment');
    const snapshot = pubs.find((p) => p.kind === 'chat_snapshot');
    if (!commitment || !snapshot) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'both chat publications are required');
    }
    // Review S2: the whole chronology is re-checked at the commit boundary:
    // commitment made ≤ posted < cutoff ≤ snapshot made ≤ posted < beacon round.
    const snapRow = getSnapshot(t, input.seasonId)!;
    if (!(
      c.createdAt <= commitment.at &&
      commitment.at < c.cutoffUnixMs &&
      c.cutoffUnixMs <= snapRow.createdAt &&
      snapRow.createdAt <= snapshot.at
    )) {
      throw new DomainError('INTEGRITY_ERROR', 'publication chronology is not valid');
    }
    if (commitment.ref === snapshot.ref && commitment.ref !== DEMO_REF) {
      throw new DomainError('INTEGRITY_ERROR', 'each publication needs its own message');
    }
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    if (input.at >= release || snapshot.at >= release) {
      throw new DomainError('INVALID_ARGUMENT', 'too late: the beacon round is already public');
    }
    const res = t
      .update(giveawaySeasons)
      .set({ state: 'DRAW_COMMITTED', updatedAt: input.at })
      .where(
        and(eq(giveawaySeasons.id, input.seasonId), eq(giveawaySeasons.state, 'ENTRIES_LOCKED')),
      )
      .run();
    if (res.changes !== 1) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'season not ENTRIES_LOCKED');
    }
    writeAudit(t, {
      action: 'season.draw_committed',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: {
        drawId: c.drawId,
        evidence: 'twitch_chat',
        commitmentRef: commitment.ref,
        snapshotRef: snapshot.ref,
      },
      at: input.at,
    });
    return getSeason(t, input.seasonId);
  });
}

// ---------------------------------------------------------------------------
// QR-045: readable chat announcements (not evidence; the public repository is)
// ---------------------------------------------------------------------------

export type AnnouncementKind = 'chat_open' | 'chat_closed' | 'chat_result';

export function getAnnouncements(db: Db, seasonId: number): AnnouncementKind[] {
  const c = getCommitment(db, seasonId);
  if (!c) return [];
  return db
    .select()
    .from(giveawayPublications)
    .where(eq(giveawayPublications.drawId, c.drawId))
    .all()
    .map((p) => p.kind)
    .filter(
      (k): k is AnnouncementKind => k === 'chat_open' || k === 'chat_closed' || k === 'chat_result',
    );
}

/** Record that the bot announced something (idempotent per kind, production only). */
/**
 * Whether `kind` is the announcement of the draw's CURRENT stage at `at`
 * (review G4/S3): open while OPEN and before the cutoff; closed while locked or
 * committed and before the beacon round; result once the winner is public.
 */
export function announcementEligible(
  db: Db,
  seasonId: number,
  kind: AnnouncementKind,
  at: number,
): boolean {
  const c = getCommitment(db, seasonId);
  if (!c || getAnnouncements(db, seasonId).includes(kind)) return false;
  const state = getSeason(db, seasonId).state;
  if (kind === 'chat_open') return state === 'OPEN' && at < c.cutoffUnixMs;
  if (kind === 'chat_closed') {
    return (
      (state === 'ENTRIES_LOCKED' || state === 'DRAW_COMMITTED') &&
      at < Number(roundReleaseUnixMs(BigInt(c.targetRound)))
    );
  }
  return state === 'WINNER_REVEALED' || state === 'PRIZE_PENDING' || state === 'COMPLETED';
}

export function recordAnnouncement(
  db: Db,
  input: {
    seasonId: number;
    /** Draw the message was prepared for (bound at preparation, review S3). */
    drawId: string;
    kind: AnnouncementKind;
    ref: string;
    text: string;
    actor: string;
    at: number;
  },
): void {
  const c = getCommitment(db, input.seasonId);
  if (!c || getAnnouncements(db, input.seasonId).includes(input.kind)) return;
  if (getEnvironment(db) !== 'production' || !CHAT_REF_RE.test(input.ref)) {
    throw new DomainError('INVALID_ARGUMENT', 'announcements are production chat messages');
  }
  // Verify draw, stage and time at record (review S3). A message that went out
  // but no longer fits is kept only as an audit trace, never as the stage's
  // announcement.
  if (
    c.drawId !== input.drawId ||
    !announcementEligible(db, input.seasonId, input.kind, input.at)
  ) {
    writeAudit(db, {
      action: 'draw.announcement_stale',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: { drawId: input.drawId, kind: input.kind, ref: input.ref },
      at: input.at,
    });
    return;
  }
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    t.insert(giveawayPublications)
      .values({
        drawId: c.drawId,
        kind: input.kind,
        url: input.ref,
        recordedAt: input.at,
        actor: input.actor,
      })
      .run();
    writeAudit(t, {
      action: 'draw.announced_chat',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: { drawId: c.drawId, kind: input.kind, ref: input.ref, text: input.text },
      at: input.at,
    });
  });
}
