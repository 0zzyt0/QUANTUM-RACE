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
  giveawayPublicationDestinations,
  giveawayPublications,
  giveawaySeasons,
  writeAudit,
} from '@quantum-race/database';
import { getSeason } from '@quantum-race/ticket-engine';
import { roundReleaseUnixMs } from './beacon.js';
import { DEMO_REF, getChatPublications } from './chat-publication.js';
import { getCommitment, getOfficialResult, getSnapshot } from './lifecycle.js';
import { getPrizeClaim } from './delivery.js';
import { TSA_ANCHORS, activeTsaAnchors, verifyTimestampToken } from './timestamp.js';

export type RepoKind =
  | 'repo_manifest'
  | 'repo_snapshot'
  | 'repo_verification'
  | 'repo_result'
  | 'repo_cancellation'
  | 'repo_receipts';

export const REPO_FILES: Record<RepoKind, string> = {
  repo_manifest: 'manifest.json',
  repo_snapshot: 'snapshot.txt',
  repo_verification: 'verification.json',
  repo_result: 'result.json',
  repo_cancellation: 'cancellation.json',
  repo_receipts: 'receipts.json',
};

const FULL_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,100}$/;
const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const B64 = /^[A-Za-z0-9+/]{16,24000}={0,2}$/;
export const TSA_URL_RE = /^https?:\/\/[A-Za-z0-9.-]{3,100}(?:\/[A-Za-z0-9._~/-]{0,100})?$/;

/** An RFC 3161 token from a public TSA over the publication receipt (base64 DER). */
export interface RepoTimestamp {
  tsaUrl: string;
  token: string;
}

export interface RepoEvidence {
  /** Numeric GitHub repository id (survives renames; pinned per draw). */
  repoId: number;
  /** `owner/repo` as GitHub reported it. */
  fullName: string;
  /** Branch the file was committed to. */
  branch: string;
  /** Commit that added the file (40 hex). */
  commitSha: string;
  /** SHA-256 of the exact bytes read back publicly at that commit. */
  sha256: string;
  /** Repository path of the file. */
  path: string;
  /** Commit time reported by GitHub — operator-influenced, never proof by itself. */
  providerAt: number;
  /** Local time when the upload was acknowledged. */
  ackAt: number;
  /** Local time when the public read-back matched. */
  readBackAt: number;
  /** Public raw URL used for the read-back. */
  rawUrl: string;
  /**
   * Independent RFC 3161 timestamps over the publication receipt (review G1).
   * Required before the deadline for the manifest and the snapshot.
   */
  timestamps: RepoTimestamp[];
}

/** Exact public URLs of a published file. */
export const blobUrl = (fullName: string, commit: string, path: string) =>
  `https://github.com/${fullName}/blob/${commit}/${path}`;
export const rawUrlOf = (fullName: string, commit: string, path: string) =>
  `https://raw.githubusercontent.com/${fullName}/${commit}/${path}`;

/**
 * Canonical publication receipt (QR-PUB-RECEIPT-V1): binds the draw, the file,
 * the repository identity, the commit and the exact bytes. Its SHA-256 is what
 * the public TSAs timestamp.
 */
export function publicationReceiptJson(drawId: string, kind: RepoKind, ev: RepoEvidence): string {
  return canonicalJson({
    schemaVersion: '1',
    kind: 'QR-PUB-RECEIPT-V1',
    drawId,
    file: REPO_FILES[kind],
    repoId: String(ev.repoId),
    repository: ev.fullName,
    branch: ev.branch,
    commit: ev.commitSha,
    path: ev.path,
    sha256: ev.sha256,
  });
}
export const receiptHash = (drawId: string, kind: RepoKind, ev: RepoEvidence) =>
  createHash('sha256')
    .update(publicationReceiptJson(drawId, kind, ev))
    .digest();

const safeTime = (x: unknown): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x > 0;

/** Strict shape check (stored or incoming evidence). */
export function parseRepoEvidence(x: unknown): RepoEvidence {
  const e = x as Partial<RepoEvidence> | null;
  const ok =
    !!e &&
    typeof e === 'object' &&
    Number.isSafeInteger(e.repoId) &&
    (e.repoId as number) > 0 &&
    typeof e.fullName === 'string' &&
    FULL_NAME_RE.test(e.fullName) &&
    typeof e.branch === 'string' &&
    BRANCH_RE.test(e.branch) &&
    typeof e.commitSha === 'string' &&
    HEX40.test(e.commitSha) &&
    typeof e.sha256 === 'string' &&
    HEX64.test(e.sha256) &&
    typeof e.path === 'string' &&
    typeof e.rawUrl === 'string' &&
    safeTime(e.providerAt) &&
    safeTime(e.ackAt) &&
    safeTime(e.readBackAt) &&
    Array.isArray(e.timestamps) &&
    e.timestamps.length <= 4 &&
    e.timestamps.every(
      (t) =>
        !!t &&
        typeof t.tsaUrl === 'string' &&
        TSA_URL_RE.test(t.tsaUrl) &&
        typeof t.token === 'string' &&
        B64.test(t.token),
    ) &&
    Object.keys(e).length === 11;
  if (!ok) throw new DomainError('INVALID_ARGUMENT', 'invalid publication evidence');
  return e as RepoEvidence;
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
    case 'repo_manifest': {
      // Review G7: the bytes must still be the committed ones.
      if (sha256hex(c.manifestJson) !== c.manifestHash) {
        throw new DomainError('INTEGRITY_ERROR', 'manifest does not match its stored hash');
      }
      return Buffer.from(c.manifestJson, 'utf8');
    }
    case 'repo_snapshot': {
      const s = getSnapshot(db, seasonId);
      if (!s) return null;
      if (sha256hex(s.snapshotText) !== s.snapshotHash) {
        throw new DomainError('INTEGRITY_ERROR', 'snapshot does not match its stored hash');
      }
      return Buffer.from(s.snapshotText, 'utf8');
    }
    case 'repo_receipts': {
      const j = receiptsJson(db, seasonId);
      return j ? Buffer.from(j, 'utf8') : null;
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
      evidence: p.evidenceJson ? parseRepoEvidence(JSON.parse(p.evidenceJson)) : null,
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
  if (season.state === 'CANCELLED') return want('repo_cancellation') ?? want('repo_receipts');
  if (season.state === 'OPEN') return want('repo_manifest');
  if (season.state === 'ENTRIES_LOCKED') return want('repo_manifest') ?? want('repo_snapshot');
  if (season.state === 'DRAW_COMMITTED') return null;
  // After the draw: verification + result once the winner was shown.
  return want('repo_verification') ?? want('repo_result') ?? want('repo_receipts');
}

/**
 * Public receipts of the deadlined files (manifest, snapshot): exact links,
 * commits, hashes and the independent timestamps. Published with the result
 * or the cancellation (review G7), so anyone can check the timing offline.
 */
export function receiptsJson(db: Db, seasonId: number): string | null {
  const c = getCommitment(db, seasonId);
  if (!c) return null;
  const season = getSeason(db, seasonId);
  const pubs = getRepoPublications(db, seasonId);
  const after = season.state === 'CANCELLED' ? 'repo_cancellation' : 'repo_result';
  if (!pubs.some((p) => p.kind === after)) return null;
  const files = pubs
    .filter((p) => p.evidence && DEADLINED.includes(p.kind))
    .map((p) => {
      const ev = p.evidence!;
      return {
        file: REPO_FILES[p.kind],
        url: p.url,
        rawUrl: ev.rawUrl,
        receipt: publicationReceiptJson(c.drawId, p.kind, ev),
        timestamps: ev.timestamps,
      };
    });
  if (files.length === 0) return null;
  return canonicalJson({
    schemaVersion: '1',
    kind: 'QR-PUB-RECEIPTS-V1',
    drawId: c.drawId,
    manifestSha256: c.manifestHash,
    snapshotSha256: getSnapshot(db, seasonId)?.snapshotHash ?? null,
    tsaAnchors: TSA_ANCHORS.map((a) => `${a.name} ${a.spkiSha256}`),
    files,
  });
}

const DEADLINED: RepoKind[] = ['repo_manifest', 'repo_snapshot'];

export interface PublicationDestination {
  repoId: number;
  fullName: string;
  branch: string;
}

/** The destination pinned for this draw (review H2), or null. */
export function getPublicationDestination(db: Db, seasonId: number): PublicationDestination | null {
  const c = getCommitment(db, seasonId);
  if (!c) return null;
  const row = db
    .select()
    .from(giveawayPublicationDestinations)
    .where(eq(giveawayPublicationDestinations.drawId, c.drawId))
    .get();
  return row ? { repoId: row.repoId, fullName: row.fullName, branch: row.branch } : null;
}

/**
 * Pin the draw's public destination BEFORE the first external attempt
 * (review H2). Idempotent for the same destination; a different one is
 * refused forever (append-only), so an acknowledged-but-unrecorded first
 * upload can never be followed by files in another repository.
 */
export function pinPublicationDestination(
  db: Db,
  input: { seasonId: number; destination: PublicationDestination; actor: string; at: number },
): PublicationDestination {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (getEnvironment(t) !== 'production') {
      throw new DomainError('INVALID_ARGUMENT', 'a demo database never publishes');
    }
    const c = getCommitment(t, input.seasonId);
    if (!c) throw new DomainError('INVALID_STATE_TRANSITION', 'no commitment');
    const d = input.destination;
    if (
      !Number.isSafeInteger(d.repoId) ||
      d.repoId <= 0 ||
      !FULL_NAME_RE.test(d.fullName) ||
      !BRANCH_RE.test(d.branch)
    ) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid publication destination');
    }
    const have = getPublicationDestination(t, input.seasonId);
    if (have) {
      if (have.repoId !== d.repoId || have.fullName !== d.fullName || have.branch !== d.branch) {
        throw new DomainError('INTEGRITY_ERROR', 'publication destination changed within the draw');
      }
      return have;
    }
    t.insert(giveawayPublicationDestinations)
      .values({ drawId: c.drawId, ...d, pinnedAt: input.at, actor: input.actor })
      .run();
    writeAudit(t, {
      action: 'draw.publication_pinned',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: { drawId: c.drawId, ...d },
      at: input.at,
    });
    return d;
  });
}

export interface EvidenceCheck {
  /** Latest instant an independent TSA dates the receipt to (min over tokens). */
  timestampedBy: number | null;
  tsas: string[];
}

/**
 * Full check of production evidence for one file (review G2): exact URLs,
 * pinned destination, exact bytes, chronology, deadlines by every clock, and
 * — for the deadlined files — at least one independent timestamp before the
 * deadline. Used at insertion AND again at the commitment boundary.
 */
export function checkRepoEvidence(
  db: Db,
  input: {
    seasonId: number;
    kind: RepoKind;
    url: string;
    evidence: unknown;
    at: number;
    /** Other publications of the draw already recorded (destination pin). */
    others: RepoPublication[];
  },
): EvidenceCheck {
  const c = getCommitment(db, input.seasonId);
  if (!c) throw new DomainError('INVALID_STATE_TRANSITION', 'no commitment');
  const ev = parseRepoEvidence(input.evidence);
  const season = getSeason(db, input.seasonId);
  const expectedPath = `${drawFolder(c.drawId, c.cutoffUnixMs, season.timezone)}/${REPO_FILES[input.kind]}`;
  if (
    ev.path !== expectedPath ||
    input.url !== blobUrl(ev.fullName, ev.commitSha, expectedPath) ||
    ev.rawUrl !== rawUrlOf(ev.fullName, ev.commitSha, expectedPath)
  ) {
    throw new DomainError('INTEGRITY_ERROR', 'publication is not this draw file');
  }
  // One destination per draw, pinned before the first attempt (review H2).
  const pin = getPublicationDestination(db, input.seasonId);
  if (!pin) throw new DomainError('INTEGRITY_ERROR', 'no pinned publication destination');
  if (pin.repoId !== ev.repoId || pin.fullName !== ev.fullName || pin.branch !== ev.branch) {
    throw new DomainError('INTEGRITY_ERROR', 'publication destination changed within the draw');
  }
  for (const o of input.others) {
    if (o.kind === input.kind || !o.evidence) continue;
    if (
      o.evidence.repoId !== ev.repoId ||
      o.evidence.fullName !== ev.fullName ||
      o.evidence.branch !== ev.branch
    ) {
      throw new DomainError('INTEGRITY_ERROR', 'publication destination changed within the draw');
    }
  }
  const bytes = artifactBytes(db, input.seasonId, input.kind);
  if (!bytes) throw new DomainError('INVALID_STATE_TRANSITION', 'nothing to publish yet');
  if (ev.sha256 !== sha256hex(bytes)) {
    throw new DomainError('INTEGRITY_ERROR', 'published bytes differ from the record');
  }
  if (!(ev.ackAt <= ev.readBackAt && ev.readBackAt <= input.at)) {
    throw new DomainError('INTEGRITY_ERROR', 'publication times are not in order');
  }
  // Every timestamp given must verify and bind this exact receipt.
  const hash = receiptHash(c.drawId, input.kind, ev);
  const anchors = activeTsaAnchors();
  const verified = ev.timestamps.map((t) => {
    try {
      return verifyTimestampToken(Buffer.from(t.token, 'base64'), hash, anchors);
    } catch {
      throw new DomainError('INTEGRITY_ERROR', 'publication timestamp does not verify');
    }
  });
  const timestampedBy = verified.length ? Math.min(...verified.map((v) => v.latestMs)) : null;
  if (DEADLINED.includes(input.kind)) {
    const snap = getSnapshot(db, input.seasonId);
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    const deadline = input.kind === 'repo_manifest' ? c.cutoffUnixMs : release;
    const madeAt = input.kind === 'repo_manifest' ? c.createdAt : (snap?.createdAt ?? Infinity);
    if ([ev.providerAt, ev.ackAt, ev.readBackAt, input.at].some((x) => !(x < deadline))) {
      throw new DomainError('SEASON_LOCKED', 'published too late');
    }
    if (timestampedBy === null || !(timestampedBy < deadline)) {
      throw new DomainError('SEASON_LOCKED', 'no independent timestamp before the deadline');
    }
    if (!(ev.ackAt >= madeAt)) {
      throw new DomainError('INTEGRITY_ERROR', 'publication before the record existed');
    }
  }
  return { timestampedBy, tsas: verified.map((v) => v.tsa) };
}

/**
 * Record a verified publication. Idempotent per kind. Fails closed when the
 * evidence does not pass {@link checkRepoEvidence} (production) or is not the
 * DEMO marker (demo databases never publish).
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
    const others = getRepoPublications(t, input.seasonId);
    const existing = others.find((p) => p.kind === input.kind);
    if (existing) return existing;
    let check: EvidenceCheck | null = null;
    if (getEnvironment(t) === 'production') {
      if (!input.evidence)
        throw new DomainError('INVALID_ARGUMENT', 'invalid publication reference');
      check = checkRepoEvidence(t, { ...input, others });
    } else {
      if (input.url !== DEMO_REF || input.evidence !== null) {
        throw new DomainError('INVALID_ARGUMENT', 'a demo database never publishes');
      }
      if (!artifactBytes(t, input.seasonId, input.kind)) {
        throw new DomainError('INVALID_STATE_TRANSITION', 'nothing to publish yet');
      }
      if (DEADLINED.includes(input.kind)) {
        const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
        const deadline = input.kind === 'repo_manifest' ? c.cutoffUnixMs : release;
        if (!(input.at < deadline)) throw new DomainError('SEASON_LOCKED', 'published too late');
      }
    }
    const ev = input.evidence;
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
      payload: {
        drawId: c.drawId,
        kind: input.kind,
        url: input.url,
        repoId: ev?.repoId ?? null,
        commit: ev?.commitSha ?? null,
        sha256: ev?.sha256 ?? null,
        timestampedBy: check?.timestampedBy ?? null,
        tsas: check?.tsas ?? [],
      },
      at: input.at,
    });
    return { kind: input.kind, url: input.url, at: input.at, evidence: ev };
  });
}

/**
 * Re-verify the recorded manifest and snapshot evidence (production). Throws
 * when anything no longer holds. Used at the commitment and by the official
 * gate, so no manual/legacy route can stand in for it (review G2).
 */
export function assertPublicRecord(
  db: Db,
  seasonId: number,
): { manifest: RepoPublication; snapshot: RepoPublication } {
  const pubs = getRepoPublications(db, seasonId);
  const m = pubs.find((p) => p.kind === 'repo_manifest');
  const s = pubs.find((p) => p.kind === 'repo_snapshot');
  if (!m?.evidence || !s?.evidence) {
    throw new DomainError(
      'PUBLICATION_MISSING',
      'manifest and snapshot must be in the public record',
    );
  }
  for (const p of [m, s]) {
    checkRepoEvidence(db, {
      seasonId,
      kind: p.kind,
      url: p.url,
      evidence: p.evidence,
      at: p.at,
      others: pubs,
    });
  }
  return { manifest: m, snapshot: s };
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
    if (getEnvironment(t) === 'production') {
      // Every field, byte, deadline and timestamp again (review G2).
      assertPublicRecord(t, input.seasonId);
    }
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
