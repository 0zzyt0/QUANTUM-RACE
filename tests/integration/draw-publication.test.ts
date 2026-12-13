/**
 * QR-007: rules bound into the public manifest, the 24 h beacon window and the
 * public cancellation record (ADR-0005 v1 failure policy).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import beacons from '../fixtures/quicknet-beacons.json';
import * as svc from '../../apps/desktop/src/main/services';
import {
  BEACON_RETRY_WINDOW_MS,
  QUICKNET,
  cancelDraw,
  listCancellations,
  CARRY_OVER_POLICY_V1,
  EARNING_SWITCH_POLICY_V1,
  UNCLAIMED_POLICY_V1,
  UNCLAIMED_POLICY_V2,
  UNCLAIMED_POLICY_V3,
  assertOfficialRules,
  committedRules,
  confirmPublications,
  finalizeDraw,
  lastCancellation,
  lockWithSnapshot,
  precommitDraw,
  roundReleaseUnixMs,
  verifyBeacon,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import {
  createSeason,
  getSeason,
  getTicketBalance,
  openSeason,
  openSeasonWithCarryOver,
  redeemTickets,
} from '@quantum-race/ticket-engine';
import { recordQp } from '@quantum-race/quantum-economy';
import { canonicalJson, getActiveConfig, saveConfig, type Db } from '@quantum-race/database';
import { memoryDb, viewer } from '../helpers/db.js';

const ROUND = 5_000_000n;
const RELEASE = Number(roundReleaseUnixMs(ROUND));
const SCHEDULED = RELEASE - 1;
const CUTOFF = SCHEDULED - 3_600_000;
const OPENS = CUTOFF - 10 * 86_400_000;
const DURING = CUTOFF - 86_400_000;
const URLS = {
  manifestUrl: 'https://github.com/0zzyt0/QUANTUM-RACE/blob/main/draws/m.json',
  snapshotUrl: 'https://discord.com/channels/x/y',
};

const vault: SeedVault = {
  seal: (s) => `test:${s.toString('hex')}`,
  unseal: (x) => Buffer.from(x.slice(5), 'hex'),
};

const real = beacons.rounds.find((r) => BigInt(r.round) === ROUND)!;
const beacon = () =>
  verifyBeacon(
    {
      chainHash: QUICKNET.chainHash,
      round: String(real.round),
      randomness: real.randomness,
      signature: real.signature,
    },
    ROUND,
  );

async function season(opts: { cap?: number | null; rulesText?: string } = {}) {
  const { db } = await memoryDb();
  if (opts.cap !== undefined) {
    const c = getActiveConfig(db, OPENS);
    saveConfig(
      db,
      { ...c, tickets: { ...c.tickets, maxTicketsPerSeason: opts.cap } },
      'owner',
      OPENS - 1,
    );
  }
  const config = getActiveConfig(db, OPENS);
  const s = createSeason(db, {
    name: 'Feb 2024',
    opensAt: OPENS,
    closesAt: CUTOFF,
    drawAt: SCHEDULED,
    timezone: 'Europe/Madrid',
    prizeSummary: 'Aurora MR',
    rulesText: opts.rulesText,
    actor: 't',
    at: OPENS,
  });
  openSeason(db, s.id, 'owner', OPENS);
  const ids: number[] = [];
  [30, 5].forEach((n, i) => {
    const v = viewer(db, i + 1);
    ids.push(v.id);
    recordQp(db, {
      eventId: `f${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: config.version,
      actor: 't',
      at: DURING,
    });
    redeemTickets(db, config, {
      eventId: `r${i}`,
      userId: v.id,
      seasonId: s.id,
      count: n,
      actor: 'chat',
      at: DURING,
    });
  });
  return { db, seasonId: s.id, ids };
}

const nextSeason = (db: Db) =>
  createSeason(db, {
    name: 'Mar 2024',
    opensAt: RELEASE + 2 * BEACON_RETRY_WINDOW_MS,
    closesAt: RELEASE + 20 * 86_400_000,
    drawAt: RELEASE + 21 * 86_400_000,
    timezone: 'Europe/Madrid',
    actor: 't',
    at: RELEASE + 2 * BEACON_RETRY_WINDOW_MS,
  });

describe('QR-007 rules in the public manifest', () => {
  it('binds rate, cap, rules hash, carry-over and switch policy at precommit', async () => {
    const rulesText = 'Bases oficiales — febrero 2024';
    const { db, seasonId } = await season({ cap: 10, rulesText });
    const c = precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    expect(c.manifest.rules).toMatchObject({
      version: '4',
      alternates: '2',
      alternatesAlgorithm: 'QR-ALT-V1',
      claimDays: '7',
      candidateDays: '3,2,2',
      rulesHash: createHash('sha256').update(rulesText, 'utf8').digest('hex'),
      giveawayQpPerTicket: '1000',
      drawCap: '10',
      weight: 'min(tickets,drawCap)',
      earningSwitches: { atCommit: { qp: true, tickets: true } },
    });
    expect(c.manifest.rules!.carryOver).toMatch(/ALL its tickets/);
    expect(c.manifest.rules!.unclaimedPolicy).toBe(UNCLAIMED_POLICY_V3);
    expect(c.manifestJson).toContain('"rules":{');
    expect(committedRules(c.manifestJson)).toEqual(c.manifest.rules);
    // The snapshot then caps the 30-ticket holder at 10.
    const snap = lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    expect(snap.total).toBe('15');
  });

  it('without a cap every ticket counts and the rules say so', async () => {
    const { db, seasonId } = await season();
    const c = precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    expect(c.manifest.rules).toMatchObject({ drawCap: null, weight: 'tickets', rulesHash: null });
  });

  it('the QP→ticket rate is frozen after commitment; the lock fails closed if altered', async () => {
    const { db, seasonId } = await season();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    const next = structuredClone(getActiveConfig(db, DURING));
    next.tickets.giveawayQpPerTicket = 500;
    expect(() => svc.assertRulesChangeAllowed(svc.planRulesChange(db, next, DURING + 1))).toThrow(
      /DRAW_RATE_FROZEN/,
    );
    saveConfig(db, next, 'bypass', DURING + 1); // written behind the services
    expect(() => lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF })).toThrow(
      /QP per ticket changed after the commitment/,
    );
  });

  it('rejects a tampered rules block (strict, review D2)', () => {
    const es = { atCommit: { qp: false, tickets: false }, policy: EARNING_SWITCH_POLICY_V1 };
    const base = {
      version: '1',
      giveawayQpPerTicket: '1000',
      rulesHash: null,
      carryOver: CARRY_OVER_POLICY_V1,
      earningSwitches: es,
    };
    const v2 = {
      ...base,
      version: '2',
      drawCap: null,
      weight: 'tickets',
      alternates: '2',
      alternatesAlgorithm: 'QR-ALT-V1',
      claimDays: '7',
      unclaimedPolicy: UNCLAIMED_POLICY_V1,
    };
    const m = (rules: unknown) => canonicalJson({ rules });
    expect(committedRules(m(v2))?.version).toBe('2');
    expect(committedRules(m({ ...base, drawCap: null, weight: 'tickets' }))?.version).toBe('1');
    const bad = [
      { ...base, drawCap: '10', weight: 'tickets' },
      { ...base, drawCap: null, weight: 'min(tickets,drawCap)' },
      { ...base, drawCap: '-1', weight: 'min(tickets,drawCap)' },
      { ...base, version: '2', drawCap: null, weight: 'tickets' }, // v2 without reserves/claim days
      { ...base, version: '1', drawCap: null, weight: 'tickets', claimDays: '7' }, // v1 with v2 fields
      { ...base, version: '3', drawCap: null, weight: 'tickets' },
      { ...v2, giveawayQpPerTicket: '9999999999999999' }, // beyond the safe integer range
      { ...v2, extra: true },
      { ...v2, rulesHash: 'abc' },
      { ...v2, carryOver: 'something else' },
      { ...v2, unclaimedPolicy: 'x' },
      { ...v2, alternates: '3' },
      {
        ...v2,
        earningSwitches: {
          atCommit: { qp: 'no', tickets: false },
          policy: EARNING_SWITCH_POLICY_V1,
        },
      },
      { ...v2, earningSwitches: { ...es, extra: 1 } },
      { ...v2, earningSwitches: { ...es, policy: 'changed' } },
    ];
    for (const rules of bad) {
      expect(() => committedRules(m(rules))).toThrow(/invalid rules/);
    }
    // Not canonical / not JSON.
    expect(() => committedRules(JSON.stringify({ rules: v2, a: 1 }))).toThrow(/canonical/);
    expect(() => committedRules('{')).toThrow(/not JSON/);
    expect(committedRules(canonicalJson({}))).toBeNull(); // pre-QR-007 manifest
    // Legacy rules never authorize an official draw.
    expect(() => assertOfficialRules(canonicalJson({}))).toThrow(/legacy/);
    expect(() => assertOfficialRules(m({ ...base, drawCap: null, weight: 'tickets' }))).toThrow(
      /legacy/,
    );
    // v2 (one total period) is still readable but no longer official (A2: per-person windows).
    expect(() => assertOfficialRules(m(v2))).toThrow(/legacy/);
    const v3 = {
      ...v2,
      version: '3',
      candidateDays: '3,2,2',
      unclaimedPolicy: UNCLAIMED_POLICY_V2,
    };
    // v3 (windows capped by the total) is readable but no longer official:
    // owner 2026-12-08 / review J2 — each person keeps their full window (v4).
    expect(committedRules(m(v3))!.version).toBe('3');
    expect(() => assertOfficialRules(m(v3))).toThrow(/legacy/);
    const v4 = { ...v3, version: '4', unclaimedPolicy: UNCLAIMED_POLICY_V3 };
    expect(assertOfficialRules(m(v4)).version).toBe('4');
    expect(() => committedRules(m({ ...v4, unclaimedPolicy: UNCLAIMED_POLICY_V2 }))).toThrow(
      /invalid rules/,
    );
    expect(() => committedRules(m({ ...v3, unclaimedPolicy: UNCLAIMED_POLICY_V3 }))).toThrow(
      /invalid rules/,
    );
    for (const bad of [
      { ...v3, candidateDays: '3,2' }, // one window per person in the chain
      { ...v3, candidateDays: '4,2,2' }, // more than the 7 days in total
      { ...v3, candidateDays: '3,0,2' },
      { ...v3, unclaimedPolicy: UNCLAIMED_POLICY_V1 },
      { ...v2, version: '3' }, // v3 without the windows
    ]) {
      expect(() => committedRules(m(bad))).toThrow(/invalid rules/);
    }
  });

  it('the lock refuses a rules text changed after the commitment (D2)', async () => {
    const { db, seasonId } = await season();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    db.$client
      .prepare("UPDATE giveaway_seasons SET rules_text = 'changed' WHERE id = ?")
      .run(seasonId);
    expect(() => lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF })).toThrow(
      /rules text changed/,
    );
  });
});

describe('QR-007 failure policy (ADR-0005 v1)', () => {
  it('finalization is refused after the 24 h window; then the draw is cancelled publicly', async () => {
    const { db, seasonId, ids } = await season();
    const c = precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    confirmPublications(db, { seasonId, ...URLS, actor: 'owner', at: CUTOFF + 60_000 });
    const late = RELEASE + BEACON_RETRY_WINDOW_MS + 1;
    // Inside the window it is not a failure yet.
    expect(() =>
      cancelDraw(db, vault, {
        seasonId,
        reason: 'beacon_unavailable',
        note: 'relays down',
        actor: 'owner',
        at: RELEASE + 60_000,
      }),
    ).toThrow(/after the 24 h/);
    expect(svc.giveawayStatus(db, RELEASE + 60_000).failure).toBeNull();
    expect(() =>
      finalizeDraw(db, vault, { seasonId, beacon: beacon(), actor: 'owner', at: late }),
    ).toThrow(/24 h beacon window/);
    expect(svc.giveawayStatus(db, late).failure).toBe('beacon_unavailable');
    const st = svc.giveawayOps.cancelForFailure(db, vault, seasonId, 'relays down', late);
    const rec = JSON.parse(st.lastCancellation!.recordJson);
    expect(rec).toMatchObject({
      kind: 'QR-DRAW-V1-CANCELLED',
      drawId: c.drawId,
      commitment: c.commitment,
      reason: 'beacon_unavailable',
      targetRound: '5000000',
      ticketPolicy: 'all-tickets-move-to-next-season',
      totalTickets: '35',
    });
    // Review D3 (QR-051): v2 record with the manifest hash, the published
    // times and a fixed public sentence; the owner's private note is never in it.
    expect(rec).toMatchObject({
      schemaVersion: '2',
      manifestHash: c.manifestHash,
      cutoffUnixMs: String(CUTOFF),
      roundReleaseUnixMs: String(RELEASE),
    });
    expect(rec.publicReason).toMatch(/could not obtain and verify the committed drand round/);
    expect(rec.publicReason).not.toMatch(/outage|unavailable network/i);
    expect(rec.limitations).toMatch(/does not prove why/);
    expect(st.lastCancellation!.recordJson).not.toContain('relays down');
    const all = listCancellations(db);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ seasonId, drawId: c.drawId, reason: 'beacon_unavailable' });
    // Anyone can check the revealed seed against the published commitment.
    expect(createHash('sha256').update(Buffer.from(rec.seed, 'hex')).digest('hex')).toBe(
      c.commitment,
    );
    expect(getSeason(db, seasonId).state).toBe('CANCELLED');
    // No reroll: the cancelled draw cannot be finalized afterwards.
    expect(() =>
      finalizeDraw(db, vault, { seasonId, beacon: beacon(), actor: 'owner', at: late + 1 }),
    ).toThrow();
    // Owner policy: every ticket moves to the next season.
    const mar = nextSeason(db);
    openSeasonWithCarryOver(db, mar.id, 'owner', RELEASE + 2 * BEACON_RETRY_WINDOW_MS);
    expect(getTicketBalance(db, ids[0]!, mar.id).tickets).toBe(30);
    expect(getTicketBalance(db, ids[1]!, mar.id).tickets).toBe(5);
  });

  it('publications not confirmed before the release: cancelled as publication_missed', async () => {
    const { db, seasonId } = await season();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    expect(svc.giveawayStatus(db, RELEASE - 1).failure).toBeNull();
    expect(svc.giveawayStatus(db, RELEASE).failure).toBe('publication_missed');
    expect(() => svc.giveawayOps.cancelForFailure(db, vault, seasonId, 'x', RELEASE)).toThrow(); // a written reason is required
    svc.giveawayOps.cancelForFailure(db, vault, seasonId, 'forgot to publish', RELEASE);
    expect(lastCancellation(db)).toMatchObject({ seasonId, reason: 'publication_missed' });
  });

  it('an ordinary cancel of a committed season also publishes the record', async () => {
    const { db, seasonId } = await season();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    svc.seasonOps.cancel(db, vault, seasonId, 'prize no longer available', DURING + 1);
    expect(getSeason(db, seasonId).state).toBe('CANCELLED');
    expect(lastCancellation(db)).toMatchObject({ seasonId, reason: 'operator' });
  });

  it('a finalized draw can never be cancelled', async () => {
    const { db, seasonId } = await season();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    confirmPublications(db, { seasonId, ...URLS, actor: 'owner', at: CUTOFF + 60_000 });
    finalizeDraw(db, vault, { seasonId, beacon: beacon(), actor: 'owner', at: RELEASE + 5_000 });
    expect(() =>
      cancelDraw(db, vault, {
        seasonId,
        reason: 'operator',
        note: 'change of mind',
        actor: 'owner',
        at: RELEASE + 10_000,
      }),
    ).toThrow(/already finalized/);
    expect(() =>
      svc.seasonOps.cancel(db, vault, seasonId, 'change of mind', RELEASE + 10_000),
    ).toThrow();
    expect(getSeason(db, seasonId).state).toBe('DRAW_FINALIZED');
  });
});
