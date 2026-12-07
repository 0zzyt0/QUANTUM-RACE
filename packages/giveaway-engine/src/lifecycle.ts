/**
 * Official draw lifecycle on top of the database (ADR-0005 v1, owner-approved 2026-12-01).
 *
 *   OPEN ──precommit──► (commitment published before cutoff)
 *   OPEN ──lockWithSnapshot (≥ cutoff)──► ENTRIES_LOCKED  + immutable snapshot
 *   ENTRIES_LOCKED ──confirmPublications (< beacon release)──► DRAW_COMMITTED
 *   DRAW_COMMITTED ──finalizeDraw(verified beacon)──► DRAW_FINALIZED  + immutable result
 *
 * Every step is one DB transaction with an audit entry. There is no reroll path:
 * finalizeDraw is idempotent and returns the stored result if called again.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { DomainError, economyConfigSchema } from '@quantum-race/shared';
import {
  type Db,
  canonicalJson,
  getActiveConfig,
  getEnvironment,
  giveawayCommitments,
  giveawayDraws,
  giveawayPublications,
  giveawaySeasons,
  giveawaySnapshotEntries,
  giveawaySnapshots,
  rewardRules,
  writeAudit,
} from '@quantum-race/database';
import { getSeason, lockEntries } from '@quantum-race/ticket-engine';
import { ALGORITHM, QUICKNET, SCHEMA_VERSION } from './constants.js';
import { TWITCH_LOGIN_RE, assertDrawId, buildSnapshot, sha256 } from './canonical.js';
import { roundReleaseUnixMs, targetRound, verifyBeacon, type VerifiedBeacon } from './beacon.js';
import { draw } from './select.js';
import { selfCheckEnvelope, serializeEnvelope, type EnvelopeV1 } from './envelope.js';

/** Seals the secret seed at rest (Electron safeStorage in the app). */
export interface SeedVault {
  seal(seed: Buffer): string;
  unseal(sealed: string): Buffer;
}

export const FAILURE_POLICY_V1 =
  'ADR-0005 v1: only the committed round is valid; retry the same round from independent relays for up to 24 h; ' +
  'no other round, no new seed, no late snapshot; on failure the draw is publicly cancelled and the seed revealed.';

export interface PaidAdvantages {
  loyaltyBonusTickets: boolean;
  quizShield: boolean;
}

/** Were payment-linked switches ON at any moment inside [from, to)? (ADR-0002 disclosure) */
export function paidAdvantagesDuring(db: Db, from: number, to: number): PaidAdvantages {
  const rows = db.select().from(rewardRules).orderBy(asc(rewardRules.version)).all();
  const out: PaidAdvantages = { loyaltyBonusTickets: false, quizShield: false };
  rows.forEach((r, i) => {
    const start = r.createdAt;
    const end = rows[i + 1]?.createdAt ?? Number.MAX_SAFE_INTEGER;
    if (start >= to || end <= from) return;
    const c = economyConfigSchema.parse(JSON.parse(r.configJson));
    out.loyaltyBonusTickets ||= c.tickets.loyaltyBonus.enabled;
    out.quizShield ||= c.quiz.subscriberShieldEnabled;
  });
  return out;
}

export function drawIdFor(db: Db, seasonId: number, at: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(at);
  const y = parts.find((p) => p.type === 'year')!.value;
  const m = parts.find((p) => p.type === 'month')!.value;
  const demo = getEnvironment(db) === 'demo' ? '-demo' : '';
  return assertDrawId(`qr-${y}-${m}-s${seasonId}${demo}`);
}

export function getCommitment(db: Db, seasonId: number) {
  return (
    db.select().from(giveawayCommitments).where(eq(giveawayCommitments.seasonId, seasonId)).get() ??
    null
  );
}

export interface Manifest {
  schemaVersion: '2';
  algorithm: 'QR-DRAW-V1';
  drawId: string;
  environment: string;
  commitment: string;
  cutoffUnixMs: string;
  scheduledDrawUnixMs: string;
  beacon: {
    network: 'quicknet';
    chainHash: string;
    scheme: string;
    round: string;
    roundReleaseUnixMs: string;
  };
  prize: string | null;
  paidAdvantages: PaidAdvantages;
  /** QR-032: participants are published under their Twitch login. */
  participantIdentity: 'twitch-login';
  failurePolicy: string;
}

// ---------------------------------------------------------------------------
// 1. Precommit (while OPEN, before the entry cutoff)
// ---------------------------------------------------------------------------

export function precommitDraw(
  db: Db,
  vault: SeedVault,
  input: { seasonId: number; actor: string; at: number },
) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const season = getSeason(t, input.seasonId);
    if (season.state !== 'OPEN')
      throw new DomainError('SEASON_NOT_OPEN', 'commit while the season is OPEN');
    if (input.at >= season.closesAt)
      throw new DomainError(
        'SEASON_LOCKED',
        'the commitment must be published BEFORE the entry cutoff',
      );
    if (getCommitment(t, season.id))
      throw new DomainError('DUPLICATE_EVENT', 'this season already has a commitment');

    const seed = randomBytes(32);
    const commitment = sha256(seed).toString('hex');
    const round = targetRound(season.closesAt, season.drawAt);
    const drawId = drawIdFor(t, season.id, season.opensAt, season.timezone);
    const manifest: Manifest = {
      schemaVersion: SCHEMA_VERSION,
      algorithm: ALGORITHM,
      drawId,
      environment: getEnvironment(t),
      commitment,
      cutoffUnixMs: String(season.closesAt),
      scheduledDrawUnixMs: String(season.drawAt),
      beacon: {
        network: 'quicknet',
        chainHash: QUICKNET.chainHash,
        scheme: QUICKNET.scheme,
        round: round.toString(),
        roundReleaseUnixMs: roundReleaseUnixMs(round).toString(),
      },
      prize: season.prizeSummary,
      paidAdvantages: paidAdvantagesDuring(t, season.opensAt, input.at + 1),
      participantIdentity: 'twitch-login',
      failurePolicy: FAILURE_POLICY_V1,
    };
    const manifestJson = canonicalJson(manifest);
    const manifestHash = sha256(manifestJson).toString('hex');
    t.insert(giveawayCommitments)
      .values({
        seasonId: season.id,
        drawId,
        commitment,
        seedSealed: vault.seal(seed),
        cutoffUnixMs: season.closesAt,
        scheduledDrawUnixMs: season.drawAt,
        chainHash: QUICKNET.chainHash,
        targetRound: round.toString(),
        manifestJson,
        manifestHash,
        environment: getEnvironment(t),
        createdAt: input.at,
        actor: input.actor,
      })
      .run();
    seed.fill(0);
    writeAudit(t, {
      action: 'draw.precommitted',
      actor: input.actor,
      targetType: 'season',
      targetId: String(season.id),
      payload: {
        drawId,
        commitment,
        round: round.toString(),
        manifestHash,
        // QR-041 C2: the draw cap is fixed from here on (rule changes refused).
        drawCap: getActiveConfig(t, input.at).tickets.maxTicketsPerSeason,
      },
      at: input.at,
    });
    return { drawId, commitment, round, manifest, manifestJson, manifestHash };
  });
}

// ---------------------------------------------------------------------------
// 2. Lock entries + capture the immutable snapshot (same transaction)
// ---------------------------------------------------------------------------

/** Draw cap recorded at precommit; undefined for commitments made before QR-041. */
function precommittedDrawCap(db: Db, seasonId: number): number | null | undefined {
  const row = db.$client
    .prepare(
      "SELECT payload_json AS p FROM audit_logs WHERE action = 'draw.precommitted' AND target_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(String(seasonId)) as { p: string } | undefined;
  if (!row) return undefined;
  const cap = (JSON.parse(row.p) as { drawCap?: unknown }).drawCap;
  if (cap === undefined) return undefined;
  if (cap === null || (typeof cap === 'number' && Number.isSafeInteger(cap) && cap > 0)) return cap;
  throw new DomainError('INTEGRITY_ERROR', 'invalid committed draw cap');
}

export function lockWithSnapshot(db: Db, input: { seasonId: number; actor: string; at: number }) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const c = getCommitment(t, input.seasonId);
    if (!c)
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'publish the commitment before locking entries',
      );
    if (input.at < c.cutoffUnixMs)
      throw new DomainError(
        'INVALID_ARGUMENT',
        'entries can only be locked at or after the published cutoff',
      );
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    if (input.at >= release)
      throw new DomainError(
        'INVALID_ARGUMENT',
        'too late: the committed beacon round is already public; cancel the draw',
      );

    // Reconciles balances with the ledger and moves OPEN → ENTRIES_LOCKED (fails closed).
    lockEntries(db, input.seasonId, input.actor, input.at);

    const rows = db.$client
      .prepare(
        `SELECT u.login AS name, b.tickets AS weight, u.id AS userId
           FROM ticket_balances b JOIN users u ON u.id = b.user_id
          WHERE b.season_id = ? AND b.tickets > 0`,
      )
      .safeIntegers(true)
      .all(input.seasonId) as Array<{ name: string; weight: bigint; userId: bigint }>;
    // QR-041 (owner decision 2026-12-07): at most `maxTicketsPerSeason` tickets
    // per viewer count in this draw (rules in force at lock); the surplus is
    // carried to the next season when it opens. null = no cap.
    const capValue = getActiveConfig(t, input.at).tickets.maxTicketsPerSeason;
    // The cap must be the one in force at precommit (QR-041 C2). Rule changes
    // are refused after commitment; anything else is tampering: fail closed.
    const committedCap = precommittedDrawCap(db, input.seasonId);
    if (committedCap !== undefined && committedCap !== capValue) {
      throw new DomainError('INTEGRITY_ERROR', 'draw cap changed after the commitment');
    }
    const drawCap = capValue === null ? null : BigInt(capValue);
    for (const r of rows) if (drawCap !== null && r.weight > drawCap) r.weight = drawCap;
    if (rows.length === 0)
      throw new DomainError('INVALID_ARGUMENT', 'no eligible tickets: cancel the season instead');
    // Public name = Twitch login (QR-032). Two participants can only share a login if our
    // stored names are stale after a Twitch rename: fail closed instead of guessing.
    const logins = new Set<string>();
    for (const r of rows) {
      if (!TWITCH_LOGIN_RE.test(r.name)) {
        throw new DomainError('INTEGRITY_ERROR', `invalid Twitch login "${r.name}"`);
      }
      if (logins.has(r.name)) {
        throw new DomainError(
          'INTEGRITY_ERROR',
          `two participants share the Twitch login "${r.name}"; refresh viewer names before locking`,
        );
      }
      logins.add(r.name);
    }
    const snap = buildSnapshot(
      c.drawId,
      rows.map((r) => ({ name: r.name, weight: r.weight })),
    );

    for (const r of rows) {
      t.insert(giveawaySnapshotEntries)
        .values({
          drawId: c.drawId,
          name: r.name,
          weight: Number(r.weight),
          userId: Number(r.userId),
        })
        .run();
    }
    t.insert(giveawaySnapshots)
      .values({
        seasonId: input.seasonId,
        drawId: c.drawId,
        snapshotText: snap.bytes.toString('utf8'),
        snapshotHash: snap.hash.toString('hex'),
        totalTickets: snap.total.toString(),
        participantCount: snap.rows.length,
        createdAt: input.at,
      })
      .run();
    const season = getSeason(t, input.seasonId);
    const paid = paidAdvantagesDuring(t, season.opensAt, season.closesAt);
    writeAudit(t, {
      action: 'draw.snapshot_captured',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: {
        drawId: c.drawId,
        snapshotHash: snap.hash.toString('hex'),
        total: snap.total.toString(),
        participants: snap.rows.length,
        paidAdvantagesDuringSeason: paid,
        drawCap: capValue,
      },
      at: input.at,
    });
    return {
      drawId: c.drawId,
      snapshotHash: snap.hash.toString('hex'),
      snapshotText: snap.bytes.toString('utf8'),
      total: snap.total.toString(),
      participants: snap.rows.length,
      paidAdvantagesDuringSeason: paid,
    };
  });
}

export function getSnapshot(db: Db, seasonId: number) {
  return (
    db.select().from(giveawaySnapshots).where(eq(giveawaySnapshots.seasonId, seasonId)).get() ??
    null
  );
}

// ---------------------------------------------------------------------------
// 3. Owner confirms the public records → DRAW_COMMITTED
// ---------------------------------------------------------------------------

const PUBLIC_URL = /^https:\/\/[^\s]{4,500}$/;

export function confirmPublications(
  db: Db,
  input: { seasonId: number; manifestUrl: string; snapshotUrl: string; actor: string; at: number },
) {
  if (!PUBLIC_URL.test(input.manifestUrl) || !PUBLIC_URL.test(input.snapshotUrl)) {
    throw new DomainError('INVALID_ARGUMENT', 'publication URLs must be https links');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const c = getCommitment(t, input.seasonId);
    const snap = getSnapshot(t, input.seasonId);
    if (!c || !snap)
      throw new DomainError('INVALID_STATE_TRANSITION', 'commitment and snapshot are required');
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    if (input.at >= release) {
      throw new DomainError(
        'INVALID_ARGUMENT',
        'too late: publications must be confirmed before the beacon round is released; cancel the draw',
      );
    }
    t.insert(giveawayPublications)
      .values({
        drawId: c.drawId,
        kind: 'manifest',
        url: input.manifestUrl,
        recordedAt: input.at,
        actor: input.actor,
      })
      .run();
    t.insert(giveawayPublications)
      .values({
        drawId: c.drawId,
        kind: 'snapshot',
        url: input.snapshotUrl,
        recordedAt: input.at,
        actor: input.actor,
      })
      .run();
    const res = t
      .update(giveawaySeasons)
      .set({ state: 'DRAW_COMMITTED', updatedAt: input.at })
      .where(eq(giveawaySeasons.id, input.seasonId))
      .run();
    if (res.changes !== 1)
      throw new DomainError('INVALID_STATE_TRANSITION', 'season not ENTRIES_LOCKED');
    writeAudit(t, {
      action: 'season.draw_committed',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: { drawId: c.drawId, manifestUrl: input.manifestUrl, snapshotUrl: input.snapshotUrl },
      at: input.at,
    });
    return getSeason(t, input.seasonId);
  });
}

// ---------------------------------------------------------------------------
// 4. Finalize with the verified beacon → DRAW_FINALIZED (no rerolls)
// ---------------------------------------------------------------------------

export interface OfficialResult {
  drawId: string;
  winnerName: string;
  /** Private: never published. */
  winnerUserId: number;
  winnerWeight: string;
  totalTickets: string;
  index: string;
  counter: string;
  envelope: EnvelopeV1;
  envelopeJson: string;
  replayed: boolean;
}

export function getOfficialResult(db: Db, seasonId: number): OfficialResult | null {
  const d = db.select().from(giveawayDraws).where(eq(giveawayDraws.seasonId, seasonId)).get();
  if (!d) return null;
  const envelope = JSON.parse(d.envelopeJson) as EnvelopeV1;
  const w = envelope.participants.find((p) => p.name === d.winnerName)!;
  return {
    drawId: d.drawId,
    winnerName: d.winnerName,
    winnerUserId: d.winnerUserId,
    winnerWeight: w.weight,
    totalTickets: envelope.totalTickets,
    index: d.selectedIndex,
    counter: d.counter,
    envelope,
    envelopeJson: d.envelopeJson,
    replayed: true,
  };
}

export function finalizeDraw(
  db: Db,
  vault: SeedVault,
  input: { seasonId: number; beacon: VerifiedBeacon; actor: string; at: number },
): OfficialResult {
  const existing = getOfficialResult(db, input.seasonId);
  if (existing) return existing; // crash/replay: same result, never a new draw

  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const season = getSeason(t, input.seasonId);
    if (season.state !== 'DRAW_COMMITTED')
      throw new DomainError('INVALID_STATE_TRANSITION', `season is ${season.state}`);
    const c = getCommitment(t, input.seasonId);
    const snapRow = getSnapshot(t, input.seasonId);
    if (!c || !snapRow) throw new DomainError('INTEGRITY_ERROR', 'missing commitment or snapshot');
    const round = BigInt(c.targetRound);
    if (input.beacon.round !== round)
      throw new DomainError('INTEGRITY_ERROR', 'beacon is not the committed round');
    if (!input.beacon.chainHash.equals(Buffer.from(c.chainHash, 'hex')))
      throw new DomainError('INTEGRITY_ERROR', 'beacon chain mismatch');
    if (input.at < Number(roundReleaseUnixMs(round)))
      throw new DomainError('INVALID_ARGUMENT', 'the committed round is not released yet');

    // A TypeScript brand does not make the proof or its Buffers immutable.
    // Reauthenticate the proof at the persistence boundary, then use ONLY the
    // freshly verified bytes and proof for selection and the stored envelope.
    const verified = verifyBeacon(input.beacon.proof, round);
    if (
      !verified.chainHash.equals(input.beacon.chainHash) ||
      !verified.randomness.equals(input.beacon.randomness) ||
      !verified.signature.equals(input.beacon.signature)
    ) {
      throw new DomainError('INTEGRITY_ERROR', 'beacon changed after verification');
    }
    const seed = vault.unseal(c.seedSealed);
    try {
      const commitmentBytes = Buffer.from(c.commitment, 'hex');
      if (seed.length !== 32 || !timingSafeEqual(sha256(seed), commitmentBytes)) {
        throw new DomainError(
          'INTEGRITY_ERROR',
          'stored seed does not match the published commitment',
        );
      }
      // Rebuild the snapshot from the stored canonical text and verify its hash.
      const entries = t
        .select()
        .from(giveawaySnapshotEntries)
        .where(eq(giveawaySnapshotEntries.drawId, c.drawId))
        .all();
      const snap = buildSnapshot(
        c.drawId,
        entries.map((e) => ({ name: e.name, weight: BigInt(e.weight) })),
      );
      if (
        snap.hash.toString('hex') !== snapRow.snapshotHash ||
        snap.bytes.toString('utf8') !== snapRow.snapshotText
      ) {
        throw new DomainError('INTEGRITY_ERROR', 'snapshot does not match its stored hash');
      }
      const r = draw(
        {
          seed,
          chainHash: verified.chainHash,
          round,
          snapshotHash: snap.hash,
          randomness: verified.randomness,
        },
        snap.rows,
        snap.total,
      );
      const envelope: EnvelopeV1 = {
        schemaVersion: SCHEMA_VERSION,
        algorithm: ALGORITHM,
        drawId: c.drawId,
        commitment: c.commitment,
        seed: seed.toString('hex'),
        cutoffUnixMs: String(c.cutoffUnixMs),
        scheduledDrawUnixMs: String(c.scheduledDrawUnixMs),
        snapshotHash: snap.hash.toString('hex'),
        participants: snap.rows.map((x) => ({ name: x.name, weight: x.weight.toString() })),
        totalTickets: snap.total.toString(),
        beacon: { ...verified.proof },
        counter: r.counter.toString(),
        index: r.index.toString(),
        winnerName: r.winner.name,
      };
      selfCheckEnvelope(envelope); // fail closed if anything is inconsistent
      const envelopeJson = serializeEnvelope(envelope);
      const winnerUserId = entries.find((e) => e.name === r.winner.name)!.userId;

      t.insert(giveawayDraws)
        .values({
          seasonId: input.seasonId,
          drawId: c.drawId,
          round: round.toString(),
          randomness: verified.proof.randomness,
          signature: verified.proof.signature,
          counter: r.counter.toString(),
          selectedIndex: r.index.toString(),
          winnerName: r.winner.name,
          winnerUserId,
          envelopeJson,
          finalizedAt: input.at,
        })
        .run();
      t.update(giveawaySeasons)
        .set({ state: 'DRAW_FINALIZED', updatedAt: input.at })
        .where(eq(giveawaySeasons.id, input.seasonId))
        .run();
      writeAudit(t, {
        action: 'draw.finalized',
        actor: input.actor,
        targetType: 'season',
        targetId: String(input.seasonId),
        payload: {
          drawId: c.drawId,
          round: round.toString(),
          index: r.index.toString(),
          counter: r.counter.toString(),
          winnerName: r.winner.name,
        },
        at: input.at,
      });
      return {
        drawId: c.drawId,
        winnerName: r.winner.name,
        winnerUserId,
        winnerWeight: r.winner.weight.toString(),
        totalTickets: snap.total.toString(),
        index: r.index.toString(),
        counter: r.counter.toString(),
        envelope,
        envelopeJson,
        replayed: false,
      };
    } finally {
      seed.fill(0);
    }
  });
}
