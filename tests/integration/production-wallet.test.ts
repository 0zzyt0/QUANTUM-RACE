import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, it, expect } from 'vitest';
import {
  type Db,
  MIGRATIONS,
  getActiveConfig,
  inspectBackup,
  openDatabase,
  productionWalletSince,
  walletEnabled,
  writeAudit,
  WALLET_ACTIVATION,
  verifyAuditChain,
  setSetting,
  setEarningControl,
} from '@quantum-race/database';
import {
  adjustTickets,
  createSeason,
  cancelSeasonKeepingTickets,
  getWalletBalance,
  getTicketBalance,
  openSeasonWithCarryOver,
  recordWalletMovement,
} from '@quantum-race/ticket-engine';
import { getCommitment, type SeedVault } from '@quantum-race/giveaway-engine';
import { recordQp, getQpBalance } from '@quantum-race/quantum-economy';
import { parseCommand } from '@quantum-race/chat-commands';
import {
  activateProductionWallet,
  previewWalletTransition,
} from '../../apps/desktop/src/main/wallet-transition.js';
import { createMonthly, seasonOps, getStandings } from '../../apps/desktop/src/main/services.js';
import { openCoin, cancelCoin, tickCoin, voteCoin } from '../../apps/desktop/src/main/coin.js';
import {
  manualWalletParticipation,
  manualWalletRedeem,
  manualWalletAdjust,
} from '../../apps/desktop/src/main/services.js';
import { handleChatCommand } from '../../apps/desktop/src/main/chat.js';
import {
  openSimpleGiveaway,
  setGiveawayLaunchPaused,
  cancelOrPostponeActive,
} from '../../apps/desktop/src/main/simple-giveaway.js';
import { memoryDb, T0, JAN_OPEN, viewer, openDecemberSeason } from '../helpers/db.js';

const dirs: string[] = [];
function directory() {
  const path = mkdtempSync(join(tmpdir(), 'wallet-test-'));
  dirs.push(path);
  return path;
}
afterEach(() => {
  for (const path of dirs.splice(0)) rmSync(path, { recursive: true, force: true });
});
function ready(db: Db, at = T0) {
  const p = previewWalletTransition(db, at);
  if (p.state !== 'ready') throw new Error(p.state);
  return p;
}
function legacy(db: Db) {
  const id = viewer(db, 1).id;
  const s = openDecemberSeason(db);
  adjustTickets(db, {
    userId: id,
    eventId: 'legacy',
    seasonId: s.id,
    amount: 100,
    actor: 'admin',
    reason: 'test fixture',
    at: T0,
  });
  expect(previewWalletTransition(db, T0).state).toBe('season');
  cancelSeasonKeepingTickets(db, s.id, 'admin', 'cancelled', T0 + 1);
  return id;
}
function fund(db: Db, id: number, at = T0) {
  for (const kind of ['giveaway', 'loyalty'] as const)
    recordQp(db, {
      eventId: kind,
      userId: id,
      kind,
      amount: 1500,
      actor: 'test',
      source: 'admin_adjustment',
      ruleVersion: 1,
      at,
    });
}

describe('QR-065 explicit production cutover', () => {
  it('migrates only outstanding tickets once, preserves QP, and retains a verified pre-activation database', async () => {
    const dir = directory();
    const filename = join(dir, 'live.sqlite');
    // Build the schema from the previous installer, then upgrade in place.
    const old = new Database(filename);
    try {
      // Build only the legacy fixture in one commit. A separate disk flush for
      // every schema statement can exhaust the Windows test timeout.
      old.transaction(() => {
        old.exec(
          'CREATE TABLE database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)',
        );
        for (const migration of MIGRATIONS.filter((m) => m.id < '0025')) {
          old.exec(migration.sql);
          old.prepare('INSERT INTO database_migrations VALUES (?, ?)').run(migration.id, T0);
        }
        old
          .prepare(
            "INSERT INTO application_settings (key,value_json,updated_at) VALUES ('environment',?,?)",
          )
          .run(JSON.stringify('production'), T0);
      })();
    } finally {
      old.close();
    }
    const live = await openDatabase({ filename, environment: 'production' });
    const { db } = live;
    let backup: string;
    try {
      expect(live.appliedMigrations[0]).toMatch(/^0025/);
      expect(live.backupPath).toBeTruthy();
      expect(walletEnabled(db)).toBe(false);
      getActiveConfig(db, T0);
      setSetting(db, 'earning_controls', { qp: true, tickets: true }, T0);
      const id = legacy(db);
      fund(db, id);
      const balance = getQpBalance(db, id);
      const next = createSeason(db, {
        name: 'January',
        opensAt: JAN_OPEN,
        closesAt: JAN_OPEN + 86400000,
        drawAt: JAN_OPEN + 86400000,
        timezone: 'Europe/Madrid',
        actor: 'test',
        at: T0 + 2,
      });
      expect(previewWalletTransition(db, T0 + 3).state).toBe('season');
      openSeasonWithCarryOver(db, next.id, 'test', JAN_OPEN);
      cancelSeasonKeepingTickets(db, next.id, 'test', 'test cancellation', JAN_OPEN + 1);
      const now = JAN_OPEN + 2;
      const before = db.$client.prepare('select total_changes()').get();
      const p = ready(db, now);
      expect(p).toMatchObject({ tickets: 100, seasons: 2, viewers: 1 });
      expect(db.$client.prepare('select total_changes()').get()).toEqual(before);
      expect(walletEnabled(db)).toBe(false);
      const result = await activateProductionWallet(db, dir, p.digest, () => now);
      backup = join(dir, result.backup);
      expect((await inspectBackup(backup, 'production')).sha256).toBe(result.sha256);
      expect(getWalletBalance(db, id)).toBe(100);
      expect(getQpBalance(db, id)).toEqual(balance);
      expect(getActiveConfig(db, now).tickets.unifiedQp).toBe(true);
      const insert = db.$client.prepare('INSERT INTO reward_rules VALUES (99, ?, ?, ?)');
      expect(() => insert.run('broken', now, 'test')).toThrow(/IMMUTABLE/);
      expect(() =>
        insert.run(
          JSON.stringify({
            version: 99,
            tickets: { unifiedQp: false, loyaltyBonus: { enabled: false } },
          }),
          now,
          'test',
        ),
      ).toThrow(/wallet requires unified QP/);
      expect(verifyAuditChain(db).ok).toBe(true);
    } finally {
      live.close();
    }
    for (const [path, active] of [
      [filename, true],
      [backup, false],
    ] as const) {
      const handle = await openDatabase({ filename: path, environment: 'production' });
      try {
        expect(walletEnabled(handle.db)).toBe(active);
        expect(getWalletBalance(handle.db, 1)).toBe(active ? 100 : 0);
        if (active)
          await expect(activateProductionWallet(handle.db, dir, '0'.repeat(64))).rejects.toThrow();
        else expect(ready(handle.db, JAN_OPEN + 3).tickets).toBe(100);
      } finally {
        handle.close();
      }
    }
  });

  it('lets the owner resolve a never-opened draft behind a newer cancelled draw', async () => {
    const { db } = await memoryDb();
    const draft = createMonthly(db, undefined, T0);
    const vault: SeedVault = {
      seal: (s) => s.toString('hex'),
      unseal: (x) => Buffer.from(x, 'hex'),
    };
    const s = openSimpleGiveaway(
      db,
      vault,
      {
        name: 'Newer',
        prize: { name: 'Demo', description: 'Rehearsal', value: '', instructions: '' },
        opensAt: T0 + 20,
        cutoffAt: T0 + 3600000,
        drawAt: T0 + 7200000,
        template: {},
        image: null,
      },
      T0 + 20,
    );
    cancelOrPostponeActive(db, vault, s.id, 'test cancellation', null, T0 + 24);
    expect(getStandings(db).season?.id).toBe(draft.id);
    expect(previewWalletTransition(db, T0 + 25).state).toBe('season');
    seasonOps.cancel(db, vault, draft.id, 'unused draft', T0 + 26);
    expect(ready(db, T0 + 27).tickets).toBe(0);
  });

  it.each(['rehearsal', 'live'])(
    'rolls back rules, activation and credits on a forced %s failure',
    async (stage) => {
      const { db, config } = await memoryDb();
      const id = legacy(db);
      const dir = directory();
      const p = ready(db, T0 + 5);
      // Persistent triggers travel with the backup. TEMP triggers stay on the original connection.
      const before = db.$client.prepare('SELECT total_changes()').get();
      db.$client.exec(
        `CREATE ${stage === 'live' ? 'TEMP' : ''} TRIGGER fail_write BEFORE INSERT ON ticket_wallet_transactions BEGIN SELECT RAISE(ABORT,'forced failure'); END`,
      );
      await expect(activateProductionWallet(db, dir, p.digest, () => T0 + 5)).rejects.toThrow(
        'forced failure',
      );
      if (stage === 'rehearsal')
        expect(db.$client.prepare('SELECT total_changes()').get()).toEqual(before);
      expect(productionWalletSince(db)).toBeNull();
      expect(getActiveConfig(db, T0 + 10)).toEqual(config);
      expect(getWalletBalance(db, id)).toBe(0);
      expect(ready(db, T0 + 10)).toEqual(p);
      expect(readdirSync(dir).filter((n) => n.endsWith('.sqlite'))).toHaveLength(1);
    },
  );
  it('rejects stale previews and intervening writes during backup', async () => {
    const { db } = await memoryDb();
    const id = viewer(db, 1).id;
    const dir = directory();
    const p = ready(db);
    fund(db, id);
    await expect(activateProductionWallet(db, dir, p.digest, () => T0)).rejects.toThrow(
      'preview changed',
    );
    expect(readdirSync(dir)).toHaveLength(0);
    const run = activateProductionWallet(db, dir, ready(db).digest, () => T0 + 1);
    setSetting(db, 'test', true, T0 + 1);
    await expect(run).rejects.toThrow('changed during backup');
    expect(walletEnabled(db)).toBe(false);
  });
  it('refuses DEMO, inconsistent audit markers and preexisting unclaimed credits', async () => {
    const demo = await memoryDb('demo');
    expect(() => ready(demo.db)).toThrow();
    const { db } = await memoryDb();
    const userId = viewer(db, 1).id;
    recordWalletMovement(db, {
      userId,
      amount: 1,
      eventId: 'unexpected',
      source: 'test',
      actor: 'test',
      at: T0,
    });
    expect(() => ready(db)).toThrow('unexpected');
    writeAudit(db, { action: WALLET_ACTIVATION, actor: 'test', at: T0 });
    expect(() => walletEnabled(db)).toThrow('invalid wallet activation');
  });
  it('blocks an open coin game, then settles one winning ticket reward without an open season', async () => {
    const { db } = await memoryDb();
    const a = viewer(db, 1),
      b = viewer(db, 2);
    const round = openCoin(db, 'qp', 50, 10, T0);
    expect(previewWalletTransition(db, T0 + 1).state).toBe('game');
    cancelCoin(db, round.id, T0 + 2);
    await activateProductionWallet(db, directory(), ready(db, T0 + 3).digest, () => T0 + 3);
    const at = T0 + 60000;
    openCoin(db, 'tickets', 3, 10, at);
    voteCoin(db, a.id, 'heads', at + 1);
    expect(voteCoin(db, a.id, 'tails', at + 2)).toBe('already_voted');
    tickCoin(db, at + 10000);
    tickCoin(db, at + 10001);
    expect([getWalletBalance(db, a.id), getWalletBalance(db, b.id)]).toEqual([3, 0]);
  });
  it('binds manual operations to the production profile and checks the redemption rate', async () => {
    const { db } = await memoryDb();
    const { id: userId, twitchUserId } = viewer(db, 1);
    const identity = { userId, twitchUserId, mode: 'production' } as const;
    const change = { ...identity, amount: 2, reason: 'approved test adjustment' };
    fund(db, userId);
    expect(() => manualWalletAdjust(db, change, T0)).toThrow();
    await activateProductionWallet(db, directory(), ready(db).digest, () => T0 + 1);
    expect(() => manualWalletAdjust(db, { ...change, mode: 'demo' }, T0 + 2)).toThrow();
    manualWalletAdjust(db, change, T0 + 3);
    const config = getActiveConfig(db, T0 + 4);
    const input = {
      ...identity,
      count: 1,
      rate: config.tickets.giveawayQpPerTicket,
      ruleVersion: config.version,
    };
    expect(() => manualWalletRedeem(db, { ...input, rate: input.rate + 1 }, T0 + 4)).toThrow();
    manualWalletRedeem(db, input, T0 + 5);
    expect(getWalletBalance(db, userId)).toBe(3);
  });
  it('accepts wallet tickets through the last millisecond even when earnings and launch are paused, never debiting QP', async () => {
    const { db } = await memoryDb();
    const userId = viewer(db, 1).id;
    fund(db, userId);
    await activateProductionWallet(db, directory(), ready(db).digest, () => T0 + 1);
    recordWalletMovement(db, {
      userId,
      eventId: 'gift',
      amount: 3,
      source: 'admin_adjustment',
      actor: 'owner',
      at: T0 + 2,
    });
    const points = getQpBalance(db, userId);
    const vault: SeedVault = {
      seal: (s) => s.toString('hex'),
      unseal: (x) => Buffer.from(x, 'hex'),
    };
    const opensAt = T0 + 20,
      cutoffAt = T0 + 3600000;
    const s = openSimpleGiveaway(
      db,
      vault,
      {
        name: 'Wallet',
        prize: { name: 'Demo', description: '', value: '', instructions: '' },
        opensAt,
        cutoffAt,
        drawAt: cutoffAt + 3600000,
        template: {},
        image: null,
      },
      opensAt,
    );
    const send = (text: string, at: number) =>
      handleChatCommand(
        db,
        {
          command: parseCommand(text)!,
          messageId: String(at),
          sentAt: at,
          at,
          chatter: { twitchUserId: '100001', login: 'pilot1', displayName: 'Pilot1' },
        },
        (key) => key,
      );
    expect(send('!participar 1', opensAt)).toBe('walletChat.reserve');
    setEarningControl(db, 'tickets', false, 'test', opensAt + 1);
    setGiveawayLaunchPaused(db, s.id, true, 'delay presentation', opensAt + 2);
    expect(send('!reclamar 1', opensAt + 3)).toBe('walletChat.paused');
    expect(send('!participar 3', opensAt + 4)).toBe('walletChat.refused');
    expect(getWalletBalance(db, userId)).toBe(2);
    expect(send('!participar 2', cutoffAt - 1)).toBe('walletChat.reserve');
    expect(send('!retirar 1', cutoffAt)).toBe('walletChat.refused');
    expect(getTicketBalance(db, userId, s.id).tickets).toBe(3);
    expect(getWalletBalance(db, userId)).toBe(0);
    expect(getQpBalance(db, userId)).toEqual(points);
    seasonOps.cancel(db, vault, s.id, 'owner cancel', cutoffAt + 10);
    expect(getWalletBalance(db, userId)).toBe(3);
    expect(getQpBalance(db, userId)).toEqual(points);
    expect(verifyAuditChain(db).ok).toBe(true);
  });
  it('uses the live cutover time, redeems combined QP, reserves by request and refunds cancellation', async () => {
    const { db } = await memoryDb();
    const id = viewer(db, 1).id;
    fund(db, id);
    const times = [T0 + 1, T0 + 8];
    await activateProductionWallet(db, directory(), ready(db).digest, () => times.shift()!);
    expect(productionWalletSince(db)).toBe(T0 + 8);
    const send = (text: string, messageId: string, sentAt: number, at = sentAt) =>
      handleChatCommand(
        db,
        {
          command: parseCommand(text)!,
          messageId,
          sentAt,
          at,
          chatter: { twitchUserId: '100001', login: 'pilot1', displayName: 'Pilot1' },
        },
        (key) => key,
      );
    expect(send('!reclamar 2', 'old', T0 + 5, T0 + 9)).toBeNull();
    expect(getWalletBalance(db, id)).toBe(0);
    expect(send('!reclamar 2', 'new', T0 + 10)).toBe('walletChat.redeemed');
    send('!reclamar 2', 'new', T0 + 10);
    expect(getWalletBalance(db, id)).toBe(2);
    const vault: SeedVault = {
      seal: (s) => s.toString('hex'),
      unseal: (x) => Buffer.from(x, 'hex'),
    };
    const s = openSimpleGiveaway(
      db,
      vault,
      {
        name: 'Test',
        prize: { name: 'Demo', description: 'Rehearsal', value: '', instructions: '' },
        opensAt: T0 + 20,
        cutoffAt: T0 + 3600000,
        drawAt: T0 + 7200000,
        template: {},
        image: null,
      },
      T0 + 20,
    );
    expect(JSON.parse(getCommitment(db, s.id)!.manifestJson).rules.version).toBe('6');
    expect(getTicketBalance(db, id, s.id).tickets).toBe(0);
    const participant = {
      mode: 'production',
      twitchUserId: '100001',
      userId: id,
      seasonId: s.id,
      count: 1,
    } as const;
    manualWalletParticipation(db, { ...participant, direction: 'reserve' }, T0 + 20);
    expect(getWalletBalance(db, id)).toBe(1);
    manualWalletParticipation(db, { ...participant, direction: 'release' }, T0 + 20);
    expect(send('!participar 2', 'reserve', T0 + 21)).toBe('walletChat.reserve');
    expect(send('!retirar 1', 'release', T0 + 22)).toBe('walletChat.release');
    expect(send('!tickets', 'balance', T0 + 23)).toBe('walletChat.balance');
    expect(getWalletBalance(db, id)).toBe(1);
    cancelOrPostponeActive(db, vault, s.id, 'test cancellation', null, T0 + 24);
    expect(getWalletBalance(db, id)).toBe(2);
    setEarningControl(db, 'tickets', false, 'test', T0 + 27);
    expect(send('!reclamar', 'delayed', T0 + 25, T0 + 29)).toBe('walletChat.paused');
    expect(getWalletBalance(db, id)).toBe(2);
  });
});
