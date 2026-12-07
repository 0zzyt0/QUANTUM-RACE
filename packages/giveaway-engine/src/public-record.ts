/**
 * QR-045 / ADR-0017 owner addendum (2026-12-07): durable public verification
 * records in a separate public repository (`QUANTUM-RACE-PUBLIC-DRAWS`).
 *
 *   OPEN (precommitted)   manifest.json     (canonical manifest)  before the cutoff
 *   ENTRIES_LOCKED        snapshot.txt      (canonical snapshot)  before the beacon round
 *   after the reveal      verification.json (envelope, with seed) + result.json
 *   cancelled             cancellation.json (public cancellation record)
 *
 * This module decides WHAT must be published and checks the evidence a
 * publisher brings back (commit-addressed URL, SHA-256 of the exact bytes,
 * provider and local times). It never talks to the network: the desktop
 * publisher uploads create-only, reads the public bytes back, then records here.
 * The draw itself (seed, round, snapshot, selection) is unchanged.
 *
 * DEMO databases never publish: they record `demo-local`, refused in production.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { DomainError } from '@quantum-race/shared';
import {
  type Db,
  auditLogs,
  canonicalJson,
  getEnvironment,
  giveawayPublications,
  giveawaySeasons,
  writeAudit,
} from '@quantum-race/database';
import { getSeason } from '@quantum-race/ticket-engine';
import { roundReleaseUnixMs } from './beacon.js';
import { DEMO_REF, getChatPublications } from './chat-publication.js';
import { getCommitment, getOfficialResult, getSnapshot } from './lifecycle.js';
import { getPrizeClaim } from './delivery.js';

export type RepoKind =
  'repo_manifest' | 'repo_snapshot' | 'repo_verification' | 'repo_result' | 'repo_cancellation';

export const REPO_FILES: Record<RepoKind, string> = {
  repo_manifest: 'manifest.json',
  repo_snapshot: 'snapshot.txt',
  repo_verification: 'verification.json',
  repo_result: 'result.json',
  repo_cancellation: 'cancellation.json',
};

/** Commit-addressed public URL of a file in the verification repository. */
export const REPO_URL_RE =
  /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}\/blob\/[0-9a-f]{40}\/draws\/\d{4}\/\d{2}\/[A-Za-z0-9._-]{1,120}\/(manifest\.json|snapshot\.txt|verification\.json|result\.json|cancellation\.json)$/;

export interface RepoEvidence {
  /** Commit that added the file (40 hex). */
  commitSha: string;
  /** SHA-256 of the exact bytes read back publicly at that commit. */
  sha256: string;
  /** Repository path of the file. */
  path: string;
  /** Commit time reported by the provider (GitHub) — provider record, not proof by itself. */
  providerAt: number;
  /** Local time when the upload was acknowledged. */
  ackAt: number;
  /** Local time when the public read-back matched. */
  readBackAt: number;
  /** Public raw URL used for the read-back. */
  rawUrl: string;
}

const sha256hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** `draws/<YYYY>/<MM>/<drawId>` by the cutoff month in the season timezone. */
export function drawFolder(drawId: string, cutoffUnixMs: number, timeZone: string): string {
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(drawId)) {
    throw new DomainError('INTEGRITY_ERROR', 'draw id not usable as a path');
  }
  const ym = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date(cutoffUnixMs))
    .slice(0, 7)
    .replace('-', '/');
  return `draws/${ym}/${drawId}`;
}

/** Public cancellation record of a season, if any. */
export function cancellationRecordJson(db: Db, seasonId: number): string | null {
  // Works inside a drizzle transaction (no raw client access).
  const row = db
    .select({ p: auditLogs.payloadJson })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, 'draw.cancelled'), eq(auditLogs.targetId, String(seasonId))))
    .orderBy(desc(auditLogs.id))
    .limit(1)
    .get();
  return row ? (JSON.parse(row.p) as { recordJson: string }).recordJson : null;
}

/** The public result summary (published only after the reveal). */
export function resultJson(db: Db, seasonId: number): string | null {
  const result = getOfficialResult(db, seasonId);
  const claim = getPrizeClaim(db, seasonId);
  if (!result || !claim) return null;
  return canonicalJson({
    schemaVersion: '1',
    kind: 'QR-RESULT-V1',
    drawId: result.drawId,
    winner: result.winnerName,
    reserves: claim.candidates.filter((c) => c.rank > 1).map((c) => c.name),
    reservesAlgorithm: 'QR-ALT-V1',
    totalTickets: result.totalTickets,
    beaconRound: result.envelope.beacon.round,
    verificationFile: REPO_FILES.repo_verification,
  });
}

/** Exact bytes expected for a kind, or null if not available (yet). */
export function artifactBytes(db: Db, seasonId: number, kind: RepoKind): Buffer | null {
  const c = getCommitment(db, seasonId);
  if (!c) return null;
  switch (kind) {
    case 'repo_manifest':
      return Buffer.from(c.manifestJson, 'utf8');
    case 'repo_snapshot': {
      const s = getSnapshot(db, seasonId);
      return s ? Buffer.from(s.snapshotText, 'utf8') : null;
    }
    case 'repo_verification': {
      // The envelope reveals the seed: only after the public reveal.
      const r = getOfficialResult(db, seasonId);
      return r && getPrizeClaim(db, seasonId) ? Buffer.from(r.envelopeJson, 'utf8') : null;
    }
    case 'repo_result': {
      const j = resultJson(db, seasonId);
      return j ? Buffer.from(j, 'utf8') : null;
    }
    case 'repo_cancellation': {
      const j = cancellationRecordJson(db, seasonId);
      return j ? Buffer.from(j, 'utf8') : null;
    }
  }
}

export interface RepoPublication {
  kind: RepoKind;
  url: string;
  at: number;
  evidence: RepoEvidence | null;
}

export function getRepoPublications(db: Db, seasonId: number): RepoPublication[] {
  const c = getCommitment(db, seasonId);
  if (!c) return [];
  return db
    .select()
    .from(giveawayPublications)
    .where(eq(giveawayPublications.drawId, c.drawId))
    .all()
    .filter((p) => p.kind.startsWith('repo_'))
    .map((p) => ({
      kind: p.kind as RepoKind,
      url: p.url,
      at: p.recordedAt,
      evidence: p.evidenceJson ? (JSON.parse(p.evidenceJson) as RepoEvidence) : null,
    }));
}

/** What must be published next for this season (in order), or null. */
export function pendingRepoArtifact(
  db: Db,
  seasonId: number,
): { kind: RepoKind; path: string; bytes: Buffer } | null {
  const season = getSeason(db, seasonId);
  const c = getCommitment(db, seasonId);
  if (!c) return null;
  const done = new Set(getRepoPublications(db, seasonId).map((p) => p.kind));
  const folder = drawFolder(c.drawId, c.cutoffUnixMs, season.timezone);
  const want = (kind: RepoKind) => {
    if (done.has(kind)) return null;
    const bytes = artifactBytes(db, seasonId, kind);
    return bytes ? { kind, path: `${folder}/${REPO_FILES[kind]}`, bytes } : null;
  };
  if (season.state === 'CANCELLED') return want('repo_cancellation');
  if (season.state === 'OPEN') return want('repo_manifest');
  if (season.state === 'ENTRIES_LOCKED') return want('repo_manifest') ?? want('repo_snapshot');
  if (season.state === 'DRAW_COMMITTED') return null;
  // After the draw: verification + result once the winner was shown.
  return want('repo_verification') ?? want('repo_result');
}

const DEADLINED: RepoKind[] = ['repo_manifest', 'repo_snapshot'];

/**
 * Record a verified publication. Idempotent per kind. Fails closed when the
 * bytes differ from the stored canonical record, the URL is not a commit-
 * addressed file of this draw, or a deadline was missed (provider OR local time).
 */
export function recordRepoPublication(
  db: Db,
  input: {
    seasonId: number;
    kind: RepoKind;
    url: string;
    evidence: RepoEvidence | null;
    actor: string;
    at: number;
  },
): RepoPublication {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const c = getCommitment(t, input.seasonId);
    if (!c) throw new DomainError('INVALID_STATE_TRANSITION', 'no commitment');
    const existing = getRepoPublications(t, input.seasonId).find((p) => p.kind === input.kind);
    if (existing) return existing;
    const bytes = artifactBytes(t, input.seasonId, input.kind);
    if (!bytes) throw new DomainError('INVALID_STATE_TRANSITION', 'nothing to publish yet');
    const env = getEnvironment(t);
    const ev = input.evidence;
    if (env === 'production') {
      if (!ev || !REPO_URL_RE.test(input.url)) {
        throw new DomainError('INVALID_ARGUMENT', 'invalid publication reference');
      }
      const season = getSeason(t, input.seasonId);
      const expectedPath = `${drawFolder(c.drawId, c.cutoffUnixMs, season.timezone)}/${REPO_FILES[input.kind]}`;
      if (
        ev.path !== expectedPath ||
        !input.url.endsWith(`/blob/${ev.commitSha}/${expectedPath}`) ||
        !/^[0-9a-f]{40}$/.test(ev.commitSha)
      ) {
        throw new DomainError('INTEGRITY_ERROR', 'publication is not this draw file');
      }
      if (ev.sha256 !== sha256hex(bytes)) {
        throw new DomainError('INTEGRITY_ERROR', 'published bytes differ from the record');
      }
      if (!(ev.ackAt <= ev.readBackAt && ev.readBackAt <= input.at)) {
        throw new DomainError('INTEGRITY_ERROR', 'publication times are not in order');
      }
    } else if (input.url !== DEMO_REF || ev !== null) {
      throw new DomainError('INVALID_ARGUMENT', 'a demo database never publishes');
    }
    // Deadlines: before the cutoff (manifest), before the beacon round (snapshot).
    if (DEADLINED.includes(input.kind)) {
      const snap = getSnapshot(t, input.seasonId);
      const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
      const deadline = input.kind === 'repo_manifest' ? c.cutoffUnixMs : release;
      const madeAt = input.kind === 'repo_manifest' ? c.createdAt : (snap?.createdAt ?? Infinity);
      const times = ev ? [ev.providerAt, ev.ackAt, ev.readBackAt, input.at] : [input.at];
      if (times.some((x) => !(x < deadline))) {
        throw new DomainError('SEASON_LOCKED', 'published too late');
      }
      if (!((ev ? ev.ackAt : input.at) >= madeAt)) {
        throw new DomainError('INTEGRITY_ERROR', 'publication before the record existed');
      }
    }
    t.insert(giveawayPublications)
      .values({
        drawId: c.drawId,
        kind: input.kind,
        url: input.url,
        recordedAt: input.at,
        actor: input.actor,
        evidenceJson: ev ? JSON.stringify(ev) : null,
      })
      .run();
    writeAudit(t, {
      action: 'draw.published_repo',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: { drawId: c.drawId, kind: input.kind, url: input.url, evidence: ev },
      at: input.at,
    });
    return { kind: input.kind, url: input.url, at: input.at, evidence: ev };
  });
}

/** True once the manifest is durably public (production) or recorded (demo). */
export function manifestPublished(db: Db, seasonId: number): boolean {
  if (getRepoPublications(db, seasonId).some((p) => p.kind === 'repo_manifest')) return true;
  // Demo seasons opened by an earlier build used chat evidence.
  return (
    getEnvironment(db) === 'demo' &&
    getChatPublications(db, seasonId).some(
      (p) => p.kind === 'chat_commitment' && p.ref === DEMO_REF,
    )
  );
}

function snapshotPublished(db: Db, seasonId: number): boolean {
  if (getRepoPublications(db, seasonId).some((p) => p.kind === 'repo_snapshot')) return true;
  return (
    getEnvironment(db) === 'demo' &&
    getChatPublications(db, seasonId).some((p) => p.kind === 'chat_snapshot' && p.ref === DEMO_REF)
  );
}

/**
 * ENTRIES_LOCKED → DRAW_COMMITTED on durable public evidence: manifest before
 * the cutoff and snapshot before the beacon round, re-checked here.
 */
export function commitWithPublicEvidence(
  db: Db,
  input: { seasonId: number; actor: string; at: number },
) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const c = getCommitment(t, input.seasonId);
    const snap = getSnapshot(t, input.seasonId);
    if (!c || !snap) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'commitment and snapshot are required');
    }
    if (!manifestPublished(t, input.seasonId) || !snapshotPublished(t, input.seasonId)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'manifest and snapshot must be public');
    }
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    if (input.at >= release) {
      throw new DomainError('INVALID_ARGUMENT', 'too late: the beacon round is already public');
    }
    const pubs = getRepoPublications(t, input.seasonId);
    const m = pubs.find((p) => p.kind === 'repo_manifest');
    const s = pubs.find((p) => p.kind === 'repo_snapshot');
    if (m && s) {
      // commitment made ≤ manifest public < cutoff ≤ snapshot made ≤ snapshot public < round
      const mAt = m.evidence?.ackAt ?? m.at;
      const sAt = s.evidence?.ackAt ?? s.at;
      if (!(
        c.createdAt <= mAt &&
        mAt < c.cutoffUnixMs &&
        c.cutoffUnixMs <= snap.createdAt &&
        snap.createdAt <= sAt &&
        sAt < release
      )) {
        throw new DomainError('INTEGRITY_ERROR', 'publication chronology is not valid');
      }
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
        evidence: m ? 'public_repository' : 'demo',
        manifest: m?.url ?? null,
        snapshot: s?.url ?? null,
      },
      at: input.at,
    });
    return getSeason(t, input.seasonId);
  });
}
