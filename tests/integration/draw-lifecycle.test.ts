/**
 * QR-005 lifecycle against the database, finalized with a REAL signed quicknet round.
 * Season times are placed in 2024 so that the committed target round is exactly 5000000.
 */
import { createHash } from 'node:crypto';
import * as svc from '../../apps/desktop/src/main/services';
import { describe, expect, it } from 'vitest';
import beacons from '../fixtures/quicknet-beacons.json';
import {
  QUICKNET,
  cancelDraw,
  cinematicSeed,
  confirmPublications,
  finalizeDraw,
  getOfficialResult,
  lockWithSnapshot,
  precommitDraw,
  roundReleaseUnixMs,
  selfCheckEnvelope,
  verifyBeacon,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import {
  createSeason,
  openSeason,
  redeemTickets,
  getSeason,
  openSeasonWithCarryOver,
  moveWalletParticipation,
  recordWalletMovement,
  getWalletBalance,
  previewFinalizedTicketSettlement,
  recoverFinalizedSurplusToWallet,
} from '@quantum-race/ticket-engine';
import { recordQp } from '@quantum-race/quantum-economy';
import { getActiveConfig, saveConfig, type Db } from '@quantum-race/database';
import { assertPlanConsistent, planRace } from '@quantum-race/race-engine';
import { memoryDb, viewer } from '../helpers/db.js';

const ROUND = 5_000_000n;
const RELEASE = Number(roundReleaseUnixMs(ROUND)); // 2024-02-13
const SCHEDULED = RELEASE - 1; // → first round strictly after = 5000000
const CUTOFF = SCHEDULED - 3_600_000;
const OPENS = CUTOFF - 10 * 86_400_000;
const DURING = CUTOFF - 86_400_000;

/** Test-only vault (the app uses Electron safeStorage). */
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

async function seasonWithEntries(tickets: number[] = [50, 25, 15, 9, 1, 0]) {
  const { db, config } = await memoryDb();
  const s = createSeason(db, {
    name: 'Feb 2024',
    opensAt: OPENS,
    closesAt: CUTOFF,
    drawAt: SCHEDULED,
    timezone: 'Europe/Madrid',
    prizeSummary: 'Aurora MR',
    actor: 't',
    at: OPENS,
  });
  openSeason(db, s.id, 'owner', OPENS);
  tickets.forEach((n, i) => {
    const v = viewer(db, i + 1);
    if (n === 0) return;
    recordQp(db, {
      eventId: `f${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: 1,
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
  return { db, seasonId: s.id };
}

function fullRun(db: Db, seasonId: number) {
  const c = precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
  const snap = lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
  confirmPublications(db, {
    seasonId,
    manifestUrl: 'https://github.com/0zzyt0/QUANTUM-RACE/blob/main/draws/m.json',
    snapshotUrl: 'https://discord.com/channels/x/y',
    actor: 'owner',
    at: CUTOFF + 60_000,
  });
  const result = finalizeDraw(db, vault, {
    seasonId,
    beacon: beacon(),
    actor: 'owner',
    at: RELEASE + 5_000,
  });
  return { c, snap, result };
}

describe('official draw lifecycle (ADR-0005 v1)', () => {
  it('runs end-to-end with a real beacon and produces a self-consistent envelope', async () => {
    const { db, seasonId } = await seasonWithEntries();
    const { c, snap, result } = fullRun(db, seasonId);
    expect(c.round).toBe(ROUND);
    expect(c.manifest.paidAdvantages).toEqual({ loyaltyBonusTickets: false, quizShield: false });
    expect(snap.participants).toBe(5); // the zero-ticket viewer is excluded
    expect(snap.total).toBe('100');
    expect(snap.snapshotText.startsWith(`QR-SNAPSHOT-V1\n${c.drawId}\n`)).toBe(true);
    expect(() => selfCheckEnvelope(result.envelope)).not.toThrow();
    expect(result.envelope.beacon.round).toBe('5000000');
    expect(result.envelope.commitment).toBe(c.commitment);
    expect(getSeason(db, seasonId).state).toBe('DRAW_FINALIZED');
    // QR-032: participants are published under their Twitch login; Twitch ids are never published.
    expect(result.envelope.participants.map((p) => p.name)).toEqual([
      'pilot1',
      'pilot2',
      'pilot3',
      'pilot4',
      'pilot5',
    ]);
    expect(result.envelopeJson).not.toMatch(/10000\d/);
    expect(result.envelope.schemaVersion).toBe('2');
  });

  it('is idempotent: finalizing again (crash, refresh, replay) returns the SAME result', async () => {
    const { db, seasonId } = await seasonWithEntries();
    const { result } = fullRun(db, seasonId);
    const again = finalizeDraw(db, vault, {
      seasonId,
      beacon: beacon(),
      actor: 'owner',
      at: RELEASE + 999_999,
    });
    expect(again.replayed).toBe(true);
    expect(again.winnerName).toBe(result.winnerName);
    expect(again.envelopeJson).toBe(result.envelopeJson);
    expect(getOfficialResult(db, seasonId)!.index).toBe(result.index);
  });

  it('the official result and every draw record are immutable', async () => {
    const { db, seasonId } = await seasonWithEntries();
    fullRun(db, seasonId);
    for (const sql of [
      "UPDATE giveaway_draws SET winner_name = 'someone_else'",
      'DELETE FROM giveaway_draws',
      "UPDATE giveaway_commitments SET commitment = 'x'",
      'DELETE FROM giveaway_snapshot_entries',
      "UPDATE giveaway_snapshots SET snapshot_hash = 'x'",
      'DELETE FROM giveaway_publications',
    ]) {
      expect(() => db.$client.exec(sql), sql).toThrow(/APPEND_ONLY/);
    }
  });

  it('a single-participant draw always selects that participant', async () => {
    const { db, seasonId } = await seasonWithEntries([1]);
    const { result } = fullRun(db, seasonId);
    expect(result.index).toBe('0');
    expect(result.totalTickets).toBe('1');
  });

  it('rejects out-of-order or late steps (ADR timing rules)', async () => {
    const { db, seasonId } = await seasonWithEntries();
    expect(() => lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF })).toThrow(
      /commitment before locking/,
    );
    expect(() => precommitDraw(db, vault, { seasonId, actor: 'owner', at: CUTOFF })).toThrow(
      /BEFORE the entry cutoff/,
    );
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    expect(() => precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING })).toThrow(
      /already has a commitment/,
    );
    expect(() => lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF - 1 })).toThrow(
      /at or after the published cutoff/,
    );
    expect(() => lockWithSnapshot(db, { seasonId, actor: 'owner', at: RELEASE })).toThrow(
      /too late/,
    );
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    expect(() =>
      confirmPublications(db, {
        seasonId,
        manifestUrl: 'http://insecure',
        snapshotUrl: 'https://x.y/z',
        actor: 'o',
        at: CUTOFF,
      }),
    ).toThrow(/https/);
    expect(() =>
      confirmPublications(db, {
        seasonId,
        manifestUrl: 'https://a.b/c',
        snapshotUrl: 'https://a.b/d',
        actor: 'o',
        at: RELEASE,
      }),
    ).toThrow(/too late/);
  });

  it('refuses a beacon for any round other than the committed one, and early finalization', async () => {
    const { db, seasonId } = await seasonWithEntries();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    confirmPublications(db, {
      seasonId,
      manifestUrl: 'https://a.b/c',
      snapshotUrl: 'https://a.b/d',
      actor: 'o',
      at: CUTOFF + 1,
    });
    const other = beacons.rounds.find((r) => BigInt(r.round) !== ROUND)!;
    const wrong = verifyBeacon(
      {
        chainHash: QUICKNET.chainHash,
        round: String(other.round),
        randomness: other.randomness,
        signature: other.signature,
      },
      BigInt(other.round),
    );
    expect(() =>
      finalizeDraw(db, vault, { seasonId, beacon: wrong, actor: 'o', at: RELEASE + 1 }),
    ).toThrow(/committed round/);
    expect(() =>
      finalizeDraw(db, vault, { seasonId, beacon: beacon(), actor: 'o', at: RELEASE - 1 }),
    ).toThrow(/not released/);
    expect(getOfficialResult(db, seasonId)).toBeNull();
  });

  it('refuses a mutated beacon proof at finalization and preserves the committed state', async () => {
    const { db, seasonId } = await seasonWithEntries();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    confirmPublications(db, {
      seasonId,
      manifestUrl: 'https://a.b/c',
      snapshotUrl: 'https://a.b/d',
      actor: 'o',
      at: CUTOFF + 1,
    });
    const tampered = beacon();
    // The original brand survives mutation. Make the proof's hash consistent
    // so the arithmetic-only envelope check would not detect a forged BLS proof.
    const forgedSignature = Buffer.alloc(48);
    const forgedRandomness = createHash('sha256').update(forgedSignature).digest();
    forgedSignature.copy(tampered.signature);
    forgedRandomness.copy(tampered.randomness);
    tampered.proof.signature = forgedSignature.toString('hex');
    tampered.proof.randomness = forgedRandomness.toString('hex');
    expect(() =>
      finalizeDraw(db, vault, { seasonId, beacon: tampered, actor: 'o', at: RELEASE + 1 }),
    ).toThrow(/invalid BLS signature/);
    const inconsistent = beacon();
    inconsistent.randomness[0] = inconsistent.randomness[0]! ^ 1;
    expect(() =>
      finalizeDraw(db, vault, { seasonId, beacon: inconsistent, actor: 'o', at: RELEASE + 1 }),
    ).toThrow(/beacon changed after verification/);
    expect(getOfficialResult(db, seasonId)).toBeNull();
    expect(getSeason(db, seasonId).state).toBe('DRAW_COMMITTED');
    expect(() =>
      finalizeDraw(db, vault, { seasonId, beacon: beacon(), actor: 'o', at: RELEASE + 1 }),
    ).not.toThrow();
  });

  it('detects a seed that does not match the published commitment', async () => {
    const { db, seasonId } = await seasonWithEntries();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF });
    confirmPublications(db, {
      seasonId,
      manifestUrl: 'https://a.b/c',
      snapshotUrl: 'https://a.b/d',
      actor: 'o',
      at: CUTOFF + 1,
    });
    const swapped: SeedVault = { seal: vault.seal, unseal: () => Buffer.alloc(32, 7) };
    expect(() =>
      finalizeDraw(db, swapped, { seasonId, beacon: beacon(), actor: 'o', at: RELEASE + 1 }),
    ).toThrow(/does not match the published commitment/);
  });

  it('refuses to lock when two participants share a Twitch login (stale names after a rename)', async () => {
    const { db, seasonId } = await seasonWithEntries([2, 3]);
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    db.$client.exec("UPDATE users SET login = 'pilot1' WHERE login = 'pilot2'");
    expect(() => lockWithSnapshot(db, { seasonId, actor: 'owner', at: CUTOFF })).toThrow(
      /share the Twitch login/,
    );
    expect(getSeason(db, seasonId).state).toBe('OPEN');
  });

  it('draw records can only be written in the matching season state', async () => {
    const { db, seasonId } = await seasonWithEntries();
    const v = db.$client.prepare('SELECT id FROM users LIMIT 1').get() as { id: number };
    expect(() =>
      db.$client.exec(
        `INSERT INTO giveaway_draws (season_id, draw_id, round, randomness, signature, counter, selected_index, winner_name, winner_user_id, envelope_json, finalized_at) VALUES (${seasonId}, 'x', '1', 'r', 's', '0', '0', 'A', ${v.id}, '{}', 0)`,
      ),
    ).toThrow(/DRAW_COMMITTED/);
  });

  it('the manifest discloses payment-linked advantages active during the season', async () => {
    const { db, seasonId } = await seasonWithEntries([3]);
    const cfg = JSON.parse(
      (
        db.$client.prepare('SELECT config_json FROM reward_rules WHERE version = 1').get() as {
          config_json: string;
        }
      ).config_json,
    );
    cfg.version = 2;
    cfg.tickets.loyaltyBonus.enabled = true;
    db.$client
      .prepare(
        "INSERT INTO reward_rules (version, config_json, created_at, created_by) VALUES (2, ?, ?, 'owner')",
      )
      .run(JSON.stringify(cfg), OPENS + 1000);
    const c = precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    expect(c.manifest.paidAdvantages.loyaltyBonusTickets).toBe(true);
  });

  it('QR-031: after the commitment the disclosed paid switches cannot change in either direction', async () => {
    const { db, seasonId } = await seasonWithEntries([3]);
    const cfg = structuredClone(getActiveConfig(db, DURING));
    cfg.version = 2;
    cfg.tickets.loyaltyBonus.enabled = true;
    db.$client
      .prepare(
        "INSERT INTO reward_rules (version, config_json, created_at, created_by) VALUES (2, ?, ?, 'owner')",
      )
      .run(JSON.stringify(cfg), OPENS + 1000);
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    const off = structuredClone(cfg);
    off.tickets.loyaltyBonus.enabled = false;
    const plan = svc.planRulesChange(db, off, DURING);
    expect(plan.openSeason).toMatchObject({ id: seasonId, drawCommitted: true });
    expect(() => svc.assertRulesChangeAllowed(plan)).toThrow(/PAID_ADVANTAGE_FROZEN/);
    // Other rule changes stay possible (confirmed and audited as odds changes).
    const other = structuredClone(cfg);
    other.presence.loyaltyQpPerMinute.tier1 = 99;
    expect(() =>
      svc.assertRulesChangeAllowed(svc.planRulesChange(db, other, DURING)),
    ).not.toThrow();
  });
});

describe('QR-016 the race reads the official result and nothing else', () => {
  it('pins the cinematic seed derivation (ADR-0008 test vector)', () => {
    expect(cinematicSeed('qr-2026-12-s1', 'a'.repeat(64))).toBe(426566994);
    expect(() => cinematicSeed('qr-2026-12-s1', 'A'.repeat(64))).toThrow();
  });

  it('has no race before the draw is finalized', async () => {
    const { db, seasonId } = await seasonWithEntries();
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: DURING });
    expect(() => svc.officialRaceInput(db)).toThrow(
      expect.objectContaining({ code: 'RACE_NOT_READY' }),
    );
  });

  it('uses the envelope participants, weights and winner, and a public, reproducible seed', async () => {
    const { db, seasonId } = await seasonWithEntries();
    const { result } = fullRun(db, seasonId);
    const race = svc.officialRaceInput(db);
    expect(race.kind).toBe('official');
    expect(race.drawId).toBe(result.drawId);
    expect(race.input.winnerName).toBe(result.winnerName);
    expect(race.input.participants.map((p) => [p.name, String(p.weight)])).toEqual(
      result.envelope.participants.map((p) => [p.name, p.weight]),
    );
    expect(race.input.seed).toBe(cinematicSeed(result.drawId, result.envelope.beacon.randomness));
    expect(svc.officialRaceInput(db)).toEqual(race); // stable across calls / restarts
    // The plan built from it always ends with the official winner.
    const plan = planRace(race.input);
    expect(() =>
      assertPlanConsistent(plan, {
        winnerName: result.winnerName,
        participants: result.envelope.participants.map((p) => ({
          name: p.name,
          weight: Number(p.weight),
        })),
      }),
    ).not.toThrow();
    expect(plan.finalists[0]).toBe(result.winnerName);
    // Demo previews are refused on the production database.
    expect(() =>
      svc.demoRaceInput(db, { size: 10, source: 'synthetic', winner: 'oneTicket' }),
    ).toThrow(expect.objectContaining({ code: 'DEMO_ONLY' }));
  });

  it('demo previews are labelled as demo and can feature a one-ticket winner', async () => {
    const { db } = await memoryDb('demo');
    const race = svc.demoRaceInput(db, {
      size: 40,
      source: 'synthetic',
      winner: 'oneTicket',
      seed: 9,
    });
    expect(race).toMatchObject({ kind: 'demo', drawId: null });
    expect(race.input.participants).toHaveLength(40);
    const w = race.input.participants.find((p) => p.name === race.input.winnerName)!;
    expect(w.weight).toBe(1);
    assertPlanConsistent(planRace(race.input), w.name);
  });
});

describe('QR-017 shared session inputs', () => {
  it('builds the official session and labels later showings as REPLAY (audit-backed)', async () => {
    const { db, seasonId } = await seasonWithEntries();
    const { result } = fullRun(db, seasonId);
    const first = svc.buildRaceSession(db, { kind: 'official', durationMs: 100_000 });
    expect(first.meta).toMatchObject({ kind: 'official', drawId: result.drawId, replay: false });
    expect(first.input).toMatchObject({ winnerName: result.winnerName, durationMs: 100_000 });
    expect(svc.markRaceStarted(db, result.drawId, 'official', RELEASE + 60_000)).toBe(true);
    expect(svc.markRaceStarted(db, result.drawId, 'official', RELEASE + 90_000)).toBe(false);
    expect(svc.buildRaceSession(db, { kind: 'official', durationMs: 90_000 }).meta.replay).toBe(
      true,
    );
    const audits = db.$client
      .prepare(`SELECT COUNT(*) FROM audit_logs WHERE action = 'race.started'`)
      .pluck()
      .get();
    expect(audits).toBe(1);
  });
});

describe('QR-065 finalized wallet surplus pilot', () => {
  it('consumes both participants weights and recovers surplus only once', async () => {
    const { db } = await memoryDb('demo');
    const config = getActiveConfig(db, OPENS);
    saveConfig(
      db,
      { ...config, tickets: { ...config.tickets, maxTicketsPerSeason: 10 } },
      'owner',
      OPENS - 1,
    );
    const season = createSeason(db, {
      name: 'Wallet settlement',
      opensAt: OPENS,
      closesAt: CUTOFF,
      drawAt: SCHEDULED,
      timezone: 'Europe/Madrid',
      actor: 'test',
      at: OPENS,
    });
    openSeason(db, season.id, 'owner', OPENS);
    const a = viewer(db, 201).id;
    const b = viewer(db, 202).id;
    for (const [userId, count] of [
      [a, 25],
      [b, 4],
    ] as const) {
      recordWalletMovement(db, {
        eventId: `grant:${userId}`,
        userId,
        amount: 100,
        source: 'test',
        actor: 'test',
        at: DURING,
      });
      moveWalletParticipation(db, {
        eventId: `reserve:${userId}`,
        userId,
        seasonId: season.id,
        count,
        direction: 'reserve',
        actor: 'test',
        at: DURING,
      });
    }
    fullRun(db, season.id);
    expect(previewFinalizedTicketSettlement(db, season.id).map((r) => r.consumed)).toEqual([10, 4]);
    expect(getWalletBalance(db, a)).toBe(90); // automatic settlement in finalization
    expect(recoverFinalizedSurplusToWallet(db, season.id, RELEASE + 6000)).toEqual({
      viewers: 0,
      tickets: 0,
    });
    expect(recoverFinalizedSurplusToWallet(db, season.id, RELEASE + 7000)).toEqual({
      viewers: 0,
      tickets: 0,
    });
    expect(getWalletBalance(db, a)).toBe(90);
    expect(getWalletBalance(db, b)).toBe(96);
    const replay = finalizeDraw(db, vault, {
      seasonId: season.id,
      beacon: beacon(),
      actor: 'owner',
      at: RELEASE + 7500,
    });
    expect(replay.replayed).toBe(true);
    expect(getWalletBalance(db, a)).toBe(90);
    const nextAt = RELEASE + 86_400_000;
    const next = createSeason(db, {
      name: 'Next',
      opensAt: nextAt,
      closesAt: nextAt + 86_400_000,
      drawAt: nextAt + 86_400_000,
      timezone: 'Europe/Madrid',
      actor: 'test',
      at: RELEASE + 8000,
    });
    expect(openSeasonWithCarryOver(db, next.id, 'owner', nextAt).carried.tickets).toBe(0);
  });
});

describe('QR-065 committed DEMO wallet cancellation', () => {
  it('binds wallet recovery before cutoff and returns tickets through official cancellation', async () => {
    const { db } = await memoryDb('demo');
    const season = createSeason(db, {
      name: 'Wallet cancellation',
      opensAt: OPENS,
      closesAt: CUTOFF,
      drawAt: SCHEDULED,
      timezone: 'Europe/Madrid',
      actor: 'test',
      at: OPENS,
    });
    openSeason(db, season.id, 'owner', OPENS);
    const userId = viewer(db, 203).id;
    recordWalletMovement(db, {
      eventId: 'grant',
      userId,
      amount: 100,
      source: 'test',
      actor: 'test',
      at: DURING,
    });
    moveWalletParticipation(db, {
      eventId: 'reserve',
      userId,
      seasonId: season.id,
      count: 30,
      direction: 'reserve',
      actor: 'test',
      at: DURING,
    });
    const commitment = precommitDraw(db, vault, {
      seasonId: season.id,
      actor: 'owner',
      at: DURING,
    });
    expect(commitment.manifest.rules?.version).toBe('5');
    lockWithSnapshot(db, { seasonId: season.id, actor: 'owner', at: CUTOFF });
    const cancelled = cancelDraw(db, vault, {
      seasonId: season.id,
      reason: 'operator',
      note: 'test cancellation',
      actor: 'owner',
      at: CUTOFF + 1,
    });
    expect(cancelled.record.ticketPolicy).toBe('all-remaining-tickets-return-to-wallet');
    expect(getWalletBalance(db, userId)).toBe(100);
    expect(getSeason(db, season.id).state).toBe('CANCELLED');
  });
});
