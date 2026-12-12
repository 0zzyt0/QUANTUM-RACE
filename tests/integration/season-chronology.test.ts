/**
 * Review T1 (QR-041 chain): seasons open in strict chronological order, never
 * side by side, so "the immediate predecessor" of the carry-over is unique.
 */
import { describe, expect, it } from 'vitest';
import {
  lockWithSnapshot,
  precommitDraw,
  roundReleaseUnixMs,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import {
  cancelSeasonKeepingTickets,
  createSeason,
  getSeason,
  redeemTickets,
  recoverableTickets,
  getTicketBalance,
  carryOverInto,
  openSeasonWithCarryOver,
} from '@quantum-race/ticket-engine';
import { getActiveConfig, type Db } from '@quantum-race/database';
import { recordQp, upsertViewer } from '@quantum-race/quantum-economy';
import { memoryDb } from '../helpers/db.js';

const DAY = 86_400_000;
// Draw times must sit on real drand rounds: anchor everything on one release.
const RELEASE = Number(roundReleaseUnixMs(5_000_000n));
const T0 = RELEASE - 60 * DAY;
const vault: SeedVault = {
  seal: (x) => `test:${x.toString('hex')}`,
  unseal: (x) => Buffer.from(x.slice(5), 'hex'),
};

/** Commit, add one participant, and lock with a snapshot (as a real draw does). */
function lock(db: Db, seasonId: number, at: number) {
  precommitDraw(db, vault, { seasonId, actor: 'owner', at: at - DAY });
  const v = upsertViewer(
    db,
    { twitchUserId: '900', login: 'pilot', displayName: 'Pilot', isFollower: false },
    at - DAY,
  );
  recordQp(db, {
    eventId: `q${seasonId}`,
    userId: v.id,
    kind: 'giveaway',
    amount: 1000,
    source: 'demo',
    ruleVersion: 1,
    actor: 't',
    at: at - DAY,
  });
  redeemTickets(db, getActiveConfig(db, at - DAY), {
    eventId: `r${seasonId}`,
    userId: v.id,
    seasonId,
    count: 1,
    actor: 'chat',
    at: at - DAY,
  });
  lockWithSnapshot(db, { seasonId, actor: 'owner', at });
}

function season(db: Db, name: string, opensAt: number, closesAt: number) {
  return createSeason(db, {
    name,
    opensAt,
    closesAt,
    drawAt: closesAt + 2 * 3_600_000,
    timezone: 'Europe/Madrid',
    actor: 't',
    at: T0,
  });
}

describe('season chronology (T1)', () => {
  it('a tie or a backdated opening is refused', async () => {
    const { db } = await memoryDb();
    const a = season(db, 'A', T0, T0 + 10 * DAY);
    openSeasonWithCarryOver(db, a.id, 'owner', T0);
    lock(db, a.id, T0 + 10 * DAY);
    const tie = season(db, 'Tie', T0, T0 + 20 * DAY);
    expect(() => openSeasonWithCarryOver(db, tie.id, 'owner', T0 + 11 * DAY)).toThrow(
      /chronological/,
    );
    const older = season(db, 'Older', T0 - 5 * DAY, T0 + 20 * DAY);
    expect(() => openSeasonWithCarryOver(db, older.id, 'owner', T0 + 11 * DAY)).toThrow(
      /chronological/,
    );
    expect(getSeason(db, tie.id).state).toBe('DRAFT');
    expect(getSeason(db, older.id).state).toBe('DRAFT');
  });

  it('never two seasons taking entries; no overlap with a predecessor that was not cancelled', async () => {
    const { db } = await memoryDb();
    const a = season(db, 'A', T0, T0 + 10 * DAY);
    openSeasonWithCarryOver(db, a.id, 'owner', T0);
    const b = season(db, 'B', T0 + 12 * DAY, T0 + 20 * DAY);
    expect(() => openSeasonWithCarryOver(db, b.id, 'owner', T0 + 12 * DAY)).toThrow(
      /still accepting/,
    );
    lock(db, a.id, T0 + 10 * DAY);
    const inside = season(db, 'Inside', T0 + 5 * DAY, T0 + 20 * DAY);
    expect(() => openSeasonWithCarryOver(db, inside.id, 'owner', T0 + 11 * DAY)).toThrow(/overlap/);
    expect(openSeasonWithCarryOver(db, b.id, 'owner', T0 + 12 * DAY).season.state).toBe('OPEN');
    // Opening an older draft after a later season opened: refused.
    const late = season(db, 'Late', T0 + 11 * DAY, T0 + 30 * DAY);
    lock(db, b.id, T0 + 20 * DAY);
    expect(() => openSeasonWithCarryOver(db, late.id, 'owner', T0 + 21 * DAY)).toThrow(
      /chronological/,
    );
  });

  it('a cancelled predecessor stopped taking entries: the next may open inside its old window', async () => {
    const { db } = await memoryDb();
    const a = season(db, 'A', T0, T0 + 10 * DAY);
    openSeasonWithCarryOver(db, a.id, 'owner', T0);
    cancelSeasonKeepingTickets(db, a.id, 'owner', 'test', T0 + 2 * DAY);
    const b = season(db, 'B', T0 + 3 * DAY, T0 + 20 * DAY);
    expect(openSeasonWithCarryOver(db, b.id, 'owner', T0 + 3 * DAY).season.state).toBe('OPEN');
    // A draft cancelled without ever opening never counts in the chain.
    const c = season(db, 'C', T0 + 25 * DAY, T0 + 30 * DAY);
    cancelSeasonKeepingTickets(db, c.id, 'owner', 'never opened', T0 + 4 * DAY);
    lock(db, b.id, T0 + 20 * DAY);
    const d = season(db, 'D', T0 + 21 * DAY, T0 + 40 * DAY);
    expect(openSeasonWithCarryOver(db, d.id, 'owner', T0 + 21 * DAY).season.state).toBe('OPEN');
  });
});

describe('legacy ties (QR-046 review)', () => {
  it('an older database with two seasons opened at the same instant fails closed at carry-over', async () => {
    const { db } = await memoryDb();
    const a = season(db, 'A', T0, T0 + 10 * DAY);
    openSeasonWithCarryOver(db, a.id, 'owner', T0);
    cancelSeasonKeepingTickets(db, a.id, 'owner', 'test', T0 + DAY);
    // A legacy tie (possible before T1): two finished seasons with the same
    // opening time, forced directly in the database.
    const b = season(db, 'B', T0 + 2 * DAY, T0 + 2 * DAY + 3_600_000);
    const c = season(db, 'C', T0 + 2 * DAY, T0 + 2 * DAY + 3_600_000);
    db.$client.exec('DROP TRIGGER season_state_transitions');
    db.$client
      .prepare("UPDATE giveaway_seasons SET state = 'COMPLETED' WHERE id IN (?, ?)")
      .run(b.id, c.id);
    const d = season(db, 'D', T0 + 3 * DAY, T0 + 20 * DAY);
    expect(() => openSeasonWithCarryOver(db, d.id, 'owner', T0 + 3 * DAY)).toThrow(/ambiguous/);
  });
});

describe('QR-065 recoverable tickets', () => {
  it('credits the entitlement once and removes it from the wallet after carry-over', async () => {
    const { db } = await memoryDb('demo');
    const a = season(db, 'Wallet A', T0, T0 + 10 * DAY);
    openSeasonWithCarryOver(db, a.id, 'owner', T0);
    const v = upsertViewer(
      db,
      { twitchUserId: '901', login: 'walletpilot', displayName: 'Wallet Pilot', isFollower: true },
      T0,
    );
    recordQp(db, {
      eventId: 'wallet:qp',
      userId: v.id,
      kind: 'giveaway',
      amount: 5000,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: T0 + 1,
    });
    redeemTickets(db, getActiveConfig(db, T0 + 2), {
      eventId: 'wallet:redeem',
      userId: v.id,
      seasonId: a.id,
      count: 5,
      actor: 'chat',
      at: T0 + 2,
    });
    expect(recoverableTickets(db, v.id)).toBe(0);
    cancelSeasonKeepingTickets(db, a.id, 'owner', 'wallet cancellation', T0 + DAY);
    expect(recoverableTickets(db, v.id)).toBe(5);
    const b = season(db, 'Wallet B', T0 + 2 * DAY, T0 + 20 * DAY);
    openSeasonWithCarryOver(db, b.id, 'owner', T0 + 2 * DAY);
    expect(recoverableTickets(db, v.id)).toBe(0);
    expect(getTicketBalance(db, v.id, b.id).tickets).toBe(5);
    expect(carryOverInto(db, b.id, T0 + 2 * DAY + 1).tickets).toBe(0);
    cancelSeasonKeepingTickets(db, b.id, 'owner', 'second cancellation', T0 + 3 * DAY);
    expect(recoverableTickets(db, v.id)).toBe(5);
  });
});
