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
import { and, asc, eq } from 'drizzle-orm';
import { DomainError, economyConfigSchema } from '@quantum-race/shared';
import {
  type Db,
  canonicalJson,
  getActiveConfig,
  getEarningControls,
  getEnvironment,
  productionWalletSince,
  walletEnabled,
  giveawayCommitments,
  giveawayDraws,
  giveawayPublications,
  giveawaySeasons,
  giveawaySnapshotEntries,
  giveawaySnapshots,
  rewardRules,
  writeAudit,
} from '@quantum-race/database';
import {
  cancelSeasonKeepingTickets,
  getSeason,
  lockEntries,
  recoverFinalizedSurplusToWallet,
  recoverCancelledTicketsToWallet,
  cancelSeason,
} from '@quantum-race/ticket-engine';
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

/** ADR-0005 v1: the committed round is retried for this long after its release. */
export const BEACON_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Published meaning of `rules.carryOver` (QR-041, owner decisions 2026-12-07). */
export const CARRY_OVER_POLICY_V1 =
  'Tickets above drawCap still belong to the viewer and move to the next season when it opens; ' +
  'if this season is cancelled, ALL its tickets move to the next season (no cap).';

/** Published meaning of `rules.earningSwitches` (QR-033, owner decision 2026-12-07). */
export const EARNING_SWITCH_POLICY_V1 =
  'The operator may pause or resume QP and ticket earning at any time; every change is audited; ' +
  'tickets already held are never removed; manual corrections require a written reason.';

/**
 * QR-007: rules that change the odds, bound into the public manifest at
 * precommit. The draw cap and the QP→ticket rate cannot change afterwards
 * (refused by the app; the lock fails closed if they differ).
 */
/** Reserves and claim period (owner decision 2026-12-07, ADR-0016). */
export const DRAW_ALTERNATES = 2;
export const PRIZE_CLAIM_DAYS_TOTAL = 7;
/**
 * Owner decision 2026-12-08 (review A2): each person in the chain has their
 * own window to answer, starting when their turn starts: winner 3 days,
 * reserve 1 two days, reserve 2 two days (7 days at most in total).
 */
export const PRIZE_CANDIDATE_DAYS: readonly number[] = [3, 2, 2];
export const UNCLAIMED_POLICY_V2 =
  'Each person in the chain has their own window to answer, counted from the start of their turn: ' +
  'the winner candidateDays[0] days, reserve 1 candidateDays[1] days, reserve 2 candidateDays[2] days ' +
  '(claimDays in total at most). The organizer contacts the current person and records date, time and ' +
  'medium. The prize passes to the next person (QR-ALT-V1, same draw) when that person refuses or is not ' +
  'eligible, or when their window ends without an answer. If none of them claims it in that order, a new ' +
  'draw is held on a later day among the same complete list, with the same rules.';
/**
 * QR-048 (owner 2026-12-08): every person keeps their FULL window from the
 * start of their turn, even if the chain then runs past claimDays; a person
 * who accepts the prize is marked "claimed" (their clock stops) and delivery
 * may come later. Rules v4.
 */
export const UNCLAIMED_POLICY_V3 =
  'Each person in the chain has their own full window to answer, counted from the start of their turn: ' +
  'the winner candidateDays[0] days, reserve 1 candidateDays[1] days, reserve 2 candidateDays[2] days; ' +
  'a window is never shortened when the previous turn ended late. The organizer contacts the current person ' +
  'and records date, time and medium. When that person accepts, the claim is recorded and their window stops; ' +
  'delivery may follow later. The prize passes to the next person (QR-ALT-V1, same draw) when that person ' +
  'refuses or is not eligible, or when their window ends without an acceptance. If none of them claims it in ' +
  'that order, a new draw is held on a later day among the same complete list, with the same rules.';
export const UNCLAIMED_POLICY_V1 =
  'The prize must be claimed within claimDays of the winner reveal, in total for the whole chain. ' +
  'The organizer contacts the current candidate and records date, time and medium. If that person refuses, ' +
  'is not eligible, does not answer, or the period ends, the prize passes to reserve 2, then to reserve 3 ' +
  '(QR-ALT-V1, same draw). If none of them claims it in that order, a new draw is held on a later day ' +
  'among the same complete list, with the same rules.';

export const WALLET_POLICY_V5 =
  'DEMO wallet pilot: finalized draw weights are consumed; unused surplus and cancelled tickets return to the wallet, net of any earlier transfers.';

export const WALLET_POLICY_V6 =
  'Only tickets explicitly reserved from the permanent wallet count. QP from subscriptions and gifts may be redeemed for tickets. Finalized snapshot weights are consumed. Surplus and cancelled reservations return to the wallet once.';

export function usesWalletRules(rules: ManifestRules | null | undefined): boolean {
  return rules?.version === '5' || rules?.version === '6';
}

export interface ManifestRules {
  version: '1' | '2' | '3' | '4' | '5' | '6';
  /** SHA-256 (hex) of the season's rules text exactly as stored (UTF-8), or null. */
  rulesHash: string | null;
  giveawayQpPerTicket: string;
  /** Maximum tickets per viewer that count in this draw; null = every ticket counts. */
  drawCap: string | null;
  weight: 'tickets' | 'min(tickets,drawCap)';
  carryOver: string;
  earningSwitches: { atCommit: { qp: boolean; tickets: boolean }; policy: string };
  /** v2: number of reserves drawn after the winner (QR-ALT-V1). */
  alternates?: string;
  alternatesAlgorithm?: 'QR-ALT-V1';
  /** v2: days to claim, in total for the winner and the reserves. */
  claimDays?: string;
  unclaimedPolicy?: string;
  /** v3: days each person has to answer, in chain order (e.g. "3,2,2"). */
  candidateDays?: string;
}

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
    out.loyaltyBonusTickets ||= c.tickets.loyaltyBonus.enabled || c.tickets.unifiedQp === true;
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
  /** QR-007 (absent in manifests committed before it). */
  rules?: ManifestRules;
}

const RULE_KEYS_V1 = [
  'version',
  'rulesHash',
  'giveawayQpPerTicket',
  'drawCap',
  'weight',
  'carryOver',
  'earningSwitches',
];
const RULE_KEYS_V2 = [
  ...RULE_KEYS_V1,
  'alternates',
  'alternatesAlgorithm',
  'claimDays',
  'unclaimedPolicy',
];
const RULE_KEYS_V3 = [...RULE_KEYS_V2, 'candidateDays'];
/** Positive integer as a decimal string, within the safe integer range. */
const safeIntString = (v: unknown) =>
  typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v) && Number.isSafeInteger(Number(v));
const sameKeys = (o: object, keys: string[]) =>
  Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));

/**
 * Rules bound by a commitment's manifest, or null for manifests committed
 * before QR-007 (review D2: strict). The manifest must be canonical JSON; the
 * rules object must have exactly the keys of its version; integers are safe
 * decimal strings; v2 binds the exact published policy texts. Anything else
 * is tampering: fail closed. Legacy (null / v1) rules never authorize an
 * official draw ({@link assertOfficialRules}).
 */
export function committedRules(manifestJson: string): ManifestRules | null {
  let m: Partial<Manifest>;
  try {
    m = JSON.parse(manifestJson) as Partial<Manifest>;
  } catch {
    throw new DomainError('INTEGRITY_ERROR', 'the committed manifest is not JSON');
  }
  if (canonicalJson(m) !== manifestJson) {
    throw new DomainError('INTEGRITY_ERROR', 'the committed manifest is not canonical');
  }
  const r = m.rules as ManifestRules | null | undefined;
  if (r === undefined) return null;
  const bad = () => {
    throw new DomainError('INTEGRITY_ERROR', 'invalid rules in the committed manifest');
  };
  if (r === null || typeof r !== 'object' || Array.isArray(r)) return bad();
  const v5 = r.version === '5';
  if (v5 && m.environment !== 'demo') return bad();
  const v6 = r.version === '6';
  if (v6 && m.environment !== 'production') return bad();
  const v4 = r.version === '4' || v5 || v6;
  const v3 = r.version === '3' || v4;
  const v2 = r.version === '2' || v3;
  if (!v2 && r.version !== '1') return bad();
  if (!sameKeys(r, v3 ? RULE_KEYS_V3 : v2 ? RULE_KEYS_V2 : RULE_KEYS_V1)) return bad();
  if (!(
    r.rulesHash === null ||
    (typeof r.rulesHash === 'string' && /^[0-9a-f]{64}$/.test(r.rulesHash))
  )) {
    return bad();
  }
  if (!safeIntString(r.giveawayQpPerTicket)) return bad();
  if (!(r.drawCap === null || safeIntString(r.drawCap))) return bad();
  if (r.weight !== (r.drawCap === null ? 'tickets' : 'min(tickets,drawCap)')) return bad();
  const es = r.earningSwitches as unknown as Record<string, unknown> | null;
  const at = es && (es.atCommit as Record<string, unknown> | null);
  if (
    !es ||
    typeof es !== 'object' ||
    !sameKeys(es, ['atCommit', 'policy']) ||
    !at ||
    typeof at !== 'object' ||
    !sameKeys(at, ['qp', 'tickets']) ||
    typeof at.qp !== 'boolean' ||
    typeof at.tickets !== 'boolean' ||
    typeof es.policy !== 'string' ||
    typeof r.carryOver !== 'string'
  ) {
    return bad();
  }
  if (v2) {
    if (
      r.carryOver !== (v6 ? WALLET_POLICY_V6 : v5 ? WALLET_POLICY_V5 : CARRY_OVER_POLICY_V1) ||
      es.policy !== EARNING_SWITCH_POLICY_V1 ||
      r.alternates !== String(DRAW_ALTERNATES) ||
      r.alternatesAlgorithm !== 'QR-ALT-V1' ||
      !safeIntString(r.claimDays) ||
      r.unclaimedPolicy !==
        (v4 ? UNCLAIMED_POLICY_V3 : v3 ? UNCLAIMED_POLICY_V2 : UNCLAIMED_POLICY_V1)
    ) {
      return bad();
    }
  }
  if (v3) {
    // One window per person in the chain, whole days, within the total.
    const days = typeof r.candidateDays === 'string' ? r.candidateDays.split(',') : [];
    if (
      days.length !== Number(r.alternates) + 1 ||
      !days.every((d) => /^[1-9][0-9]{0,2}$/.test(d)) ||
      days.reduce((a, d) => a + Number(d), 0) > Number(r.claimDays)
    ) {
      return bad();
    }
  }
  return r;
}

/**
 * Review D2: an official draw needs the complete current rules (v3: rate, cap,
 * rules text hash, carry-over, earning-switch policy, reserves, claim period,
 * per-person answer windows and unclaimed policy) in its committed manifest.
 * Older manifests are refused.
 */
export function assertOfficialRules(manifestJson: string): ManifestRules {
  const r = committedRules(manifestJson);
  if (!r || (r.version !== '4' && r.version !== '6')) {
    throw new DomainError(
      'OFFICIAL_NOT_APPROVED',
      'this draw was committed with legacy rules: it cannot be an official draw',
    );
  }
  return r;
}

// ---------------------------------------------------------------------------
// 1. Precommit (while OPEN, before the entry cutoff)
// ---------------------------------------------------------------------------

export function precommitDraw(
  db: Db,
  vault: SeedVault,
  input: { seasonId: number; actor: string; at: number; walletPilot?: boolean },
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
    const config = getActiveConfig(t, input.at);
    const cap = config.tickets.maxTicketsPerSeason;
    const switches = getEarningControls(t);
    const walletPilot =
      getEnvironment(t) === 'demo' &&
      (input.walletPilot === true ||
        !!db.$client
          .prepare(
            "SELECT 1 FROM ticket_transactions WHERE season_id = ? AND source = 'wallet_participation' LIMIT 1",
          )
          .get(season.id));
    const since = productionWalletSince(t);
    if (since !== null && (season.opensAt < since || !config.tickets.unifiedQp))
      throw new DomainError('RULES_FROZEN', 'invalid wallet season boundary');
    const rules: ManifestRules = {
      version: since !== null ? '6' : walletPilot ? '5' : '4',
      rulesHash: season.rulesText === null ? null : sha256(season.rulesText).toString('hex'),
      giveawayQpPerTicket: String(config.tickets.giveawayQpPerTicket),
      drawCap: cap === null ? null : String(cap),
      weight: cap === null ? 'tickets' : 'min(tickets,drawCap)',
      carryOver:
        since !== null ? WALLET_POLICY_V6 : walletPilot ? WALLET_POLICY_V5 : CARRY_OVER_POLICY_V1,
      earningSwitches: {
        atCommit: { qp: switches.qp, tickets: switches.tickets },
        policy: EARNING_SWITCH_POLICY_V1,
      },
      alternates: String(DRAW_ALTERNATES),
      alternatesAlgorithm: 'QR-ALT-V1',
      claimDays: String(PRIZE_CLAIM_DAYS_TOTAL),
      unclaimedPolicy: UNCLAIMED_POLICY_V3,
      candidateDays: PRIZE_CANDIDATE_DAYS.join(','),
    };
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
      rules,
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
        drawCap: cap,
        giveawayQpPerTicket: config.tickets.giveawayQpPerTicket,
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
    const lockConfig = getActiveConfig(t, input.at);
    const capValue = lockConfig.tickets.maxTicketsPerSeason;
    // The cap must be the one in force at precommit (QR-041 C2), as published in
    // the manifest (QR-007). Rule changes are refused after commitment; anything
    // else is tampering: fail closed.
    const published = committedRules(c.manifestJson);
    const committedCap = published
      ? published.drawCap === null
        ? null
        : Number(published.drawCap)
      : precommittedDrawCap(db, input.seasonId);
    if (committedCap !== undefined && committedCap !== capValue) {
      throw new DomainError('INTEGRITY_ERROR', 'draw cap changed after the commitment');
    }
    // Review D2: the season's rules text must still be the committed one.
    if (published) {
      const text = getSeason(t, input.seasonId).rulesText;
      const hash = text === null ? null : sha256(text).toString('hex');
      if (hash !== published.rulesHash) {
        throw new DomainError('INTEGRITY_ERROR', 'the rules text changed after the commitment');
      }
    }
    if (
      published &&
      published.giveawayQpPerTicket !== String(lockConfig.tickets.giveawayQpPerTicket)
    ) {
      throw new DomainError('INTEGRITY_ERROR', 'QP per ticket changed after the commitment');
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
    // ADR-0005 v1: the same round is retried for 24 h; after that the draw is
    // publicly cancelled (cancelDraw), never finalized late.
    if (input.at > Number(roundReleaseUnixMs(round)) + BEACON_RETRY_WINDOW_MS)
      throw new DomainError(
        'DRAW_WINDOW_EXPIRED',
        'the 24 h beacon window has passed: cancel the draw under the failure policy',
      );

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
      // Respect the policy committed for this draw.
      if (walletEnabled(t) && usesWalletRules(committedRules(c.manifestJson))) {
        recoverFinalizedSurplusToWallet(db, input.seasonId, input.at);
      }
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

// ---------------------------------------------------------------------------
// 5. Public cancellation of a committed draw (ADR-0005 v1 failure policy)
// ---------------------------------------------------------------------------

export type DrawCancelReason = 'beacon_unavailable' | 'publication_missed' | 'operator';

export interface CancellationRecord {
  /** '2' since QR-051 (review D3); older records stay as they were written. */
  schemaVersion: '1' | '2';
  kind: 'QR-DRAW-V1-CANCELLED';
  drawId: string;
  commitment: string;
  /** Revealed so anyone can check it matches the commitment (SHA-256). */
  seed: string;
  targetRound: string;
  snapshotHash: string | null;
  totalTickets: string | null;
  reason: DrawCancelReason;
  cancelledAtUnixMs: string;
  ticketPolicy: 'all-tickets-move-to-next-season' | 'all-remaining-tickets-return-to-wallet';
  /** v2: hash of the committed manifest (prize, dates, rules, policies). */
  manifestHash?: string;
  /** v2: published entry cutoff and the committed beacon round's release time. */
  cutoffUnixMs?: string;
  roundReleaseUnixMs?: string;
  /**
   * v2: fixed public sentence for the category. The owner's written note is
   * private (audit only) and is never part of this record.
   */
  publicReason?: string;
  /** v2: what the revealed seed does and does not show. */
  limitations?: string;
}

/**
 * Review D3: one fixed public sentence per category. "beacon_unavailable" says
 * what happened from this app's point of view — an elapsed retry window — and
 * never claims an independently verified outage of the beacon network.
 */
export const CANCELLATION_PUBLIC_REASON: Record<DrawCancelReason, string> = {
  publication_missed:
    'The commitment or the frozen entry list was not posted in chat in time, so the draw could not go ahead under the published rules.',
  beacon_unavailable:
    'This app could not obtain and verify the committed drand round within the published 24-hour retry window.',
  operator:
    'The organizer cancelled the draw before it was finalized; the written reason was recorded privately.',
};

export const CANCELLATION_LIMITATIONS =
  'The revealed seed shows that the commitment was not changed. It does not prove why the draw was cancelled, that the beacon network was really unavailable, or that no other draw was abandoned; records are kept by the organizer.';

/**
 * Cancel a season whose draw was committed, under the published failure
 * policy, and produce the public cancellation record (seed revealed). There is
 * no reroll: the season is cancelled and, per the owner's policy, every ticket
 * moves to the next season.
 *
 * - `publication_missed`: entries locked but publications not confirmed before
 *   the beacon release.
 * - `beacon_unavailable`: committed, not finalized, and the 24 h retry window
 *   after the release has passed.
 * - `operator`: any other cancellation before finalization (written reason
 *   required); recorded publicly the same way.
 *
 * Never possible once a result exists (finalized draws are not cancellable).
 */
export function cancelDraw(
  db: Db,
  vault: SeedVault,
  input: { seasonId: number; reason: DrawCancelReason; note: string; actor: string; at: number },
): { record: CancellationRecord; recordJson: string } {
  const note = input.note.trim();
  if (note.length < 3 || note.length > 500) {
    throw new DomainError('INVALID_ARGUMENT', 'a written reason (3–500 characters) is required');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const season = getSeason(t, input.seasonId);
    const c = getCommitment(t, input.seasonId);
    if (!c) throw new DomainError('INVALID_STATE_TRANSITION', 'this season has no commitment');
    if (getOfficialResult(t, input.seasonId)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'the draw is already finalized');
    }
    const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
    if (input.reason === 'publication_missed') {
      // Locked but the list was not published before the beacon round, or
      // still open past the cutoff without the published commitment (or past
      // the beacon round: entries can no longer be prepared in time).
      const lockedLate = season.state === 'ENTRIES_LOCKED' && input.at >= release;
      const openLate =
        season.state === 'OPEN' &&
        input.at >= season.closesAt &&
        (input.at >= release || !commitmentPublishedIn(t, c.drawId));
      if (!lockedLate && !openLate) {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          'publication_missed applies only once the publication can no longer happen in time',
        );
      }
    } else if (input.reason === 'beacon_unavailable') {
      if (season.state !== 'DRAW_COMMITTED' || input.at <= release + BEACON_RETRY_WINDOW_MS) {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          'beacon_unavailable applies only after the 24 h retry window',
        );
      }
    } else if (!['OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED'].includes(season.state)) {
      throw new DomainError('INVALID_STATE_TRANSITION', `season is ${season.state}`);
    }
    const seed = vault.unseal(c.seedSealed);
    try {
      if (seed.length !== 32 || !timingSafeEqual(sha256(seed), Buffer.from(c.commitment, 'hex'))) {
        throw new DomainError('INTEGRITY_ERROR', 'stored seed does not match the commitment');
      }
      const snap = getSnapshot(t, input.seasonId);
      const walletPilot = walletEnabled(t) && usesWalletRules(committedRules(c.manifestJson));
      const record: CancellationRecord = {
        schemaVersion: '2',
        kind: 'QR-DRAW-V1-CANCELLED',
        drawId: c.drawId,
        commitment: c.commitment,
        seed: seed.toString('hex'),
        targetRound: c.targetRound,
        snapshotHash: snap?.snapshotHash ?? null,
        totalTickets: snap?.totalTickets ?? null,
        reason: input.reason,
        cancelledAtUnixMs: String(Math.trunc(input.at)),
        ticketPolicy: walletPilot
          ? 'all-remaining-tickets-return-to-wallet'
          : 'all-tickets-move-to-next-season',
        manifestHash: c.manifestHash,
        cutoffUnixMs: String(c.cutoffUnixMs),
        roundReleaseUnixMs: String(release),
        publicReason: CANCELLATION_PUBLIC_REASON[input.reason],
        limitations: CANCELLATION_LIMITATIONS,
      };
      const recordJson = canonicalJson(record);
      // Cancels the season and moves every ticket on (owner decision 2026-12-07).
      if (walletPilot) {
        cancelSeason(t, input.seasonId, input.actor, `draw ${input.reason}: ${note}`, input.at);
        recoverCancelledTicketsToWallet(db, input.seasonId, input.at);
      } else {
        cancelSeasonKeepingTickets(
          db,
          input.seasonId,
          input.actor,
          `draw ${input.reason}: ${note}`,
          input.at,
        );
      }
      writeAudit(t, {
        action: 'draw.cancelled',
        actor: input.actor,
        targetType: 'season',
        targetId: String(input.seasonId),
        payload: { drawId: c.drawId, reason: input.reason, note, recordJson },
        at: input.at,
      });
      return { record, recordJson };
    } finally {
      seed.fill(0);
    }
  });
}

/** The most recent public cancellation record, if any (for re-publishing). */
/**
 * Review D3: every cancellation ever recorded, newest first (not only the
 * last one), each with its public record. The private note is not included.
 */
export function listCancellations(db: Db): Array<{
  seasonId: number;
  drawId: string;
  recordJson: string;
  reason: DrawCancelReason;
  at: number;
}> {
  const rows = db.$client
    .prepare(
      "SELECT target_id AS id, payload_json AS p, created_at AS at FROM audit_logs WHERE action = 'draw.cancelled' ORDER BY id DESC",
    )
    .all() as Array<{ id: string; p: string; at: number }>;
  return rows.map((row) => {
    const p = JSON.parse(row.p) as { drawId: string; recordJson: string; reason: DrawCancelReason };
    return {
      seasonId: Number(row.id),
      drawId: p.drawId,
      recordJson: p.recordJson,
      reason: p.reason,
      at: row.at,
    };
  });
}

export function lastCancellation(
  db: Db,
): { seasonId: number; recordJson: string; reason: DrawCancelReason; at: number } | null {
  const row = db.$client
    .prepare(
      "SELECT target_id AS id, payload_json AS p, created_at AS at FROM audit_logs WHERE action = 'draw.cancelled' ORDER BY id DESC LIMIT 1",
    )
    .get() as { id: string; p: string; at: number } | undefined;
  if (!row) return null;
  const p = JSON.parse(row.p) as { recordJson: string; reason: DrawCancelReason };
  return { seasonId: Number(row.id), recordJson: p.recordJson, reason: p.reason, at: row.at };
}

/** The commitment of this draw was published (chat in production, DEMO marker in a demo). */
function commitmentPublishedIn(db: Db, drawId: string): boolean {
  return !!db
    .select({ id: giveawayPublications.id })
    .from(giveawayPublications)
    .where(
      and(
        eq(giveawayPublications.drawId, drawId),
        eq(giveawayPublications.kind, 'chat_commitment'),
      ),
    )
    .get();
}
