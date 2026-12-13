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
import { and, eq, ne } from 'drizzle-orm';
import { DomainError } from '@quantum-race/shared';
import {
  auditLogs,
  type Db,
  getEnvironment,
  giveawayPublications,
  giveawaySeasons,
  writeAudit,
} from '@quantum-race/database';
import { getSeason } from '@quantum-race/ticket-engine';
import { roundReleaseUnixMs } from './beacon.js';
import { sha256 } from './canonical.js';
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

/** Broadcaster id of a production chat reference, or null for `demo-local`. */
function chatChannel(ref: string): string | null {
  return CHAT_REF_RE.test(ref) ? ref.split(':')[1]! : null;
}

/** The exact text recorded with a chat publication (from its audit entry). */
function recordedText(db: Db, seasonId: number, drawId: string, kind: string): string[] {
  return db
    .select({ payloadJson: auditLogs.payloadJson })
    .from(auditLogs)
    .where(
      and(eq(auditLogs.action, 'draw.published_chat'), eq(auditLogs.targetId, String(seasonId))),
    )
    .all()
    .map((r) => JSON.parse(r.payloadJson) as { drawId?: string; kind?: string; text?: string })
    .filter((x) => x.drawId === drawId && x.kind === kind)
    .map((x) => String(x.text ?? ''));
}

/**
 * Both chat publications exist and their chronology holds:
 * commitment made ≤ posted < cutoff ≤ snapshot made ≤ posted < beacon round,
 * each in its own message (production refs only in production). Used at the
 * commitment and again by the official gate (owner decision 2026-12-08: the
 * bot's chat posts are the publication; no public repository, no timestamps).
 *
 * Review J1 (QR-048), also checked again at finalization:
 * - both messages in the same channel, and that channel is the connected
 *   broadcaster when the caller knows it (`opts.channelId`);
 * - no message id is reused by another draw (no replay of old evidence);
 * - the text recorded for each post is exactly the text rebuilt now from the
 *   stored commitment/manifest and snapshot (so neither changed after posting),
 *   and the stored manifest still hashes to the published manifest hash;
 * - every time is a safe integer, and `opts.at` (the caller's clock) is not
 *   before the posts (clock rollback).
 */
export function assertChatRecord(
  db: Db,
  seasonId: number,
  opts: { channelId?: string | null; at?: number } = {},
): { commitment: ChatPublication; snapshot: ChatPublication } {
  const c = getCommitment(db, seasonId);
  const snapRow = getSnapshot(db, seasonId);
  if (!c || !snapRow) {
    throw new DomainError('INVALID_STATE_TRANSITION', 'commitment and snapshot are required');
  }
  const pubs = getChatPublications(db, seasonId);
  const commitment = pubs.find((p) => p.kind === 'chat_commitment');
  const snapshot = pubs.find((p) => p.kind === 'chat_snapshot');
  if (!commitment || !snapshot) {
    throw new DomainError('PUBLICATION_MISSING', 'both chat publications are required');
  }
  const production = getEnvironment(db) === 'production';
  if (production) {
    if (!CHAT_REF_RE.test(commitment.ref) || !CHAT_REF_RE.test(snapshot.ref)) {
      throw new DomainError('INTEGRITY_ERROR', 'production publications must be chat messages');
    }
    const channel = chatChannel(commitment.ref);
    if (channel !== chatChannel(snapshot.ref)) {
      throw new DomainError('INTEGRITY_ERROR', 'both publications must be in the same channel');
    }
    if (opts.channelId !== undefined && opts.channelId !== channel) {
      throw new DomainError(
        'INTEGRITY_ERROR',
        "the publications are not in the connected broadcaster's channel",
      );
    }
    const reused = db
      .select({ drawId: giveawayPublications.drawId })
      .from(giveawayPublications)
      .where(
        and(
          ne(giveawayPublications.drawId, c.drawId),
          eq(giveawayPublications.url, commitment.ref),
        ),
      )
      .all()
      .concat(
        db
          .select({ drawId: giveawayPublications.drawId })
          .from(giveawayPublications)
          .where(
            and(
              ne(giveawayPublications.drawId, c.drawId),
              eq(giveawayPublications.url, snapshot.ref),
            ),
          )
          .all(),
      );
    if (reused.length > 0) {
      throw new DomainError('INTEGRITY_ERROR', 'a publication message belongs to another draw');
    }
  }
  const times = [commitment.at, snapshot.at, c.createdAt, c.cutoffUnixMs, snapRow.createdAt];
  if (!times.every((x) => Number.isSafeInteger(x))) {
    throw new DomainError('INTEGRITY_ERROR', 'publication times are not valid');
  }
  if (!(
    c.createdAt <= commitment.at &&
    commitment.at < c.cutoffUnixMs &&
    c.cutoffUnixMs <= snapRow.createdAt &&
    snapRow.createdAt <= snapshot.at
  )) {
    throw new DomainError('INTEGRITY_ERROR', 'publication chronology is not valid');
  }
  if (opts.at !== undefined && !(Number.isSafeInteger(opts.at) && opts.at >= snapshot.at)) {
    throw new DomainError('INTEGRITY_ERROR', 'the clock is behind the recorded publications');
  }
  if (commitment.ref === snapshot.ref && commitment.ref !== DEMO_REF) {
    throw new DomainError('INTEGRITY_ERROR', 'each publication needs its own message');
  }
  if (snapshot.at >= Number(roundReleaseUnixMs(BigInt(c.targetRound)))) {
    throw new DomainError('INVALID_ARGUMENT', 'too late: the beacon round is already public');
  }
  if (sha256(c.manifestJson).toString('hex') !== c.manifestHash) {
    throw new DomainError('INTEGRITY_ERROR', 'the stored manifest does not match its hash');
  }
  const expected = {
    chat_commitment: commitmentChatText(c),
    chat_snapshot: snapshotChatText({
      drawId: c.drawId,
      snapshotHash: snapRow.snapshotHash,
      participantCount: snapRow.participantCount,
      totalTickets: snapRow.totalTickets,
    }),
  } as const;
  for (const kind of ['chat_commitment', 'chat_snapshot'] as const) {
    const texts = recordedText(db, seasonId, c.drawId, kind);
    if (texts.length !== 1 || texts[0] !== expected[kind]) {
      throw new DomainError('INTEGRITY_ERROR', 'the posted text does not match the stored draw');
    }
  }
  return { commitment, snapshot };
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
    const { commitment, snapshot } = assertChatRecord(t, input.seasonId);
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    if (input.at >= release) {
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
