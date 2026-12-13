/** QR-065. Exercise the Twitch accounting path without connecting a channel. */
import { describe, expect, it } from 'vitest';
import { buildAliasIndex, DEFAULT_ALIASES, parseCommand } from '@quantum-race/chat-commands';
import {
  type Db,
  setEarningControl,
  setSetting,
  setViewerBlocked,
  pseudonymizeDemoViewer,
  twitchEventReceipts,
  users,
  subscriptionEvents,
  verifyAuditChain,
} from '@quantum-race/database';
import { getQpBalance, reconcileBalances } from '@quantum-race/quantum-economy';
import { getWalletBalance, getTicketBalance } from '@quantum-race/ticket-engine';
import {
  handleChatCommand,
  handleWalletDemoChat,
  type Translate,
} from '../../apps/desktop/src/main/chat.js';
import {
  controlWalletParticipation,
  enablePermanentQp,
} from '../../apps/desktop/src/main/services.js';
import { openSimpleGiveaway } from '../../apps/desktop/src/main/simple-giveaway.js';
import { simulateSubEvent, subOverview } from '../../apps/desktop/src/main/sub-rewards.js';
import {
  processDemoSubscription,
  processTwitchNotice,
} from '../../apps/desktop/src/main/twitch-events.js';
import { ipcRequests } from '../../apps/desktop/src/shared/ipc.js';
import { memoryDb, T0, viewer } from '../helpers/db.js';

const tr: Translate = (key, vars) => key + ' ' + JSON.stringify(vars);
const cutoff = T0 + 3600000;
const aliases = { ...DEFAULT_ALIASES, reserve: ['entrar', 'reserve'] };
const input = (text: string, messageId: string, sentAt: number, at = sentAt) => ({
  messageId,
  sentAt,
  at,
  command: parseCommand(text, buildAliasIndex(aliases))!,
  chatter: { twitchUserId: '100001', login: 'pilot1', displayName: 'Pilot1' },
});
const send = (db: Db, text: string, key: string, sentAt = T0 + 100, at = sentAt) =>
  handleWalletDemoChat(db, input(text, key, sentAt, at), tr);
const subscription = { kind: 'sub', tier: 'tier3', redeliver: true } as const;
async function setup() {
  const { db } = await memoryDb('demo');
  const u = viewer(db, 1);
  const selected = { userId: u.id, twitchUserId: u.twitchUserId };
  enablePermanentQp(db, T0 + 1);
  setSetting(db, 'chat_command_aliases_v1', aliases, T0 + 2);
  return { db, selected, id: u.id };
}
async function withDraw() {
  const ctx = await setup();
  const { db, selected } = ctx;
  simulateSubEvent(db, { ...subscription, viewer: selected }, T0 + 3);
  send(db, '!reclamar 2', 'fund', T0 + 4);
  const s = openSimpleGiveaway(
    db,
    { seal: (s) => s.toString('hex'), unseal: (x) => Buffer.from(x, 'hex') },
    {
      name: 'Twitch rehearsal',
      prize: { name: 'Demo', description: 'Rehearsal', value: '', instructions: '' },
      opensAt: T0 + 10,
      cutoffAt: cutoff,
      drawAt: cutoff + 3600000,
      template: {},
      image: null,
    },
    T0 + 10,
  );
  return { ...ctx, season: s.id };
}
const receipts = (db: Db) => db.select().from(twitchEventReceipts).all();

describe('QR-065 Twitch rehearsal', () => {
  it('credits one existing subscriber once per purchase and reserves only on explicit command', async () => {
    const { db, id, selected } = await setup();
    expect(simulateSubEvent(db, { ...subscription, viewer: selected }, T0 + 3)).toEqual({
      loyaltyQp: 2500,
      duplicateIgnored: true,
    });
    simulateSubEvent(
      db,
      { ...subscription, kind: 'resub', tier: 'tier1', viewer: selected },
      T0 + 4,
    );
    expect(db.select().from(users).all()).toHaveLength(1);
    expect(receipts(db)).toHaveLength(2);
    expect(subOverview(db, T0 + 10).month).toMatchObject({ subs: 1, resubs: 1, loyaltyQp: 3000 });
    expect(send(db, '!qp', 'qp')).toContain('chat.unifiedQp');
    expect(send(db, '!ayuda', 'help')).toContain('!entrar');
    expect(send(db, '!reclamar 3', 'redeem')).toContain('walletChat.redeemed');
    expect(send(db, '!redeem 3', 'redeem')).toBeNull();
    expect(getWalletBalance(db, id)).toBe(3);
    expect(getQpBalance(db, id).loyaltyQp).toBe(0);
    expect(send(db, '!tickets', 't')).toContain('"reserved":0');
    expect(send(db, '!entrar 2', 'before')).toContain('chat.noSeason');
    expect(getWalletBalance(db, id)).toBe(3);
    expect(reconcileBalances(db)).toEqual([]);
  });
  it('handles a gift bundle, its recipients and an anonymous gift without duplicate QP', async () => {
    const { db, id, selected } = await setup();
    const bundle = {
      kind: 'gift',
      tier: 'tier1',
      viewer: selected,
      quantity: 5,
      redeliver: true,
    } as const;
    expect(simulateSubEvent(db, bundle, T0 + 4).loyaltyQp).toBe(1200);
    expect(simulateSubEvent(db, { ...bundle, anonymous: true }, T0 + 5).loyaltyQp).toBe(0);
    expect(receipts(db)).toHaveLength(12);
    expect(db.select().from(subscriptionEvents).all()).toHaveLength(12);
    expect(subOverview(db, T0 + 6).active.gifted).toBe(10);
    expect(getQpBalance(db, id).loyaltyQp).toBe(1200);
    const pilots = db
      .select()
      .from(users)
      .all()
      .filter((u) => u.id !== id);
    expect(pilots).toHaveLength(10);
    for (const u of pilots) expect(getQpBalance(db, u.id).loyaltyQp).toBe(0);
    expect(receipts(db).filter((r) => r.twitchUserId === null)).toHaveLength(1);
    expect(reconcileBalances(db)).toEqual([]);
  });
  it('rolls back a whole gift batch if a recipient receipt fails', async () => {
    const { db, selected, id } = await setup();
    db.$client.exec(
      "CREATE TEMP TRIGGER fail_recipient BEFORE INSERT ON twitch_event_receipts WHEN NEW.message_id LIKE '%:r1' BEGIN SELECT RAISE(ABORT,'receipt failure'); END",
    );
    expect(() =>
      simulateSubEvent(
        db,
        { ...subscription, kind: 'gift', quantity: 5, viewer: selected },
        T0 + 3,
      ),
    ).toThrow();
    expect(getQpBalance(db, id).loyaltyQp).toBe(0);
    expect(receipts(db)).toEqual([]);
    expect(db.select().from(subscriptionEvents).all()).toEqual([]);
    expect(db.select().from(users).all()).toHaveLength(1);
  });
  it('keeps DEMO and broadcaster ingestion separate and rejects forged renderer fields', async () => {
    const { db } = await setup();
    const prod = (await memoryDb('production')).db;
    const n = {
      messageId: 'demo-sub:local',
      sentAt: T0,
      event: {
        type: 'channel.subscribe',
        userId: '100001',
        login: 'pilot1',
        displayName: 'Pilot1',
        isGift: false,
        tier: '1000',
      },
    } as const;
    expect(processTwitchNotice(db, n, T0)).toBe('not_production');
    expect(processTwitchNotice(prod, n, T0)).toBe('ignored');
    expect(() => processDemoSubscription(prod, n, T0)).toThrow();
    expect(() => processDemoSubscription(db, { ...n, messageId: 'live-id' }, T0)).toThrow();
    expect(() => simulateSubEvent(prod, subscription, T0)).toThrow();
    expect(handleWalletDemoChat(prod, input('!reclamar', 'p', T0), tr)).toBeNull();
    expect(handleChatCommand(db, input('!reclamar', 'd', T0), tr)).toBeNull();
    expect(receipts(db)).toEqual([]);
    expect(receipts(prod)).toEqual([]);
    expect(
      ipcRequests['subs.simulate'].safeParse({
        ...subscription,
        messageId: 'forged',
        loyaltyQp: 10000,
      }).success,
    ).toBe(false);
  });
  it('rejects stale and masked identities instead of paying a different viewer', async () => {
    const { db, selected } = await setup();
    expect(() =>
      simulateSubEvent(
        db,
        { ...subscription, viewer: { ...selected, twitchUserId: '991' } },
        T0 + 3,
      ),
    ).toThrow();
    pseudonymizeDemoViewer(db, selected.twitchUserId, T0 + 4);
    expect(() => simulateSubEvent(db, { ...subscription, viewer: selected }, T0 + 5)).toThrow();
    expect(receipts(db)).toHaveLength(0);
  });
  it('retains a zero-award receipt across an earning pause and replay', async () => {
    const { db, id } = await setup();
    const n = {
      messageId: 'demo-sub:delayed',
      sentAt: T0 + 15,
      event: {
        type: 'channel.subscribe',
        userId: '100001',
        login: 'pilot1',
        displayName: 'Pilot1',
        isGift: false,
        tier: '1000',
      },
    } as const;
    setEarningControl(db, 'qp', false, 'owner', T0 + 10);
    setEarningControl(db, 'qp', true, 'owner', T0 + 20);
    expect(processDemoSubscription(db, n, T0 + 30)).toBe('paused');
    expect(processDemoSubscription(db, n, T0 + 31)).toBe('duplicate');
    expect(getQpBalance(db, id).loyaltyQp).toBe(0);
    expect(receipts(db)).toMatchObject([{ outcome: 'paused' }]);
  });
  it('uses the requested wallet alias for invalid counts and never redirects entries to QP redemption', async () => {
    const { db, id, season } = await withDraw();
    const before = getQpBalance(db, id);
    for (const alias of ['entrar', 'reserve', 'retirar', 'reclamar']) {
      const reply = send(db, '!' + alias + ' 0', 'invalid-' + alias);
      expect(reply).toContain('walletChat.badCount');
      expect(reply).toContain('"alias":"' + alias + '"');
    }
    expect(getWalletBalance(db, id)).toBe(2);
    expect(getTicketBalance(db, id, season).tickets).toBe(0);
    expect(getQpBalance(db, id)).toEqual(before);
  });
  it('shows only reserved tickets in odds and rankings, and handles releases once', async () => {
    const { db, id, season } = await withDraw();
    expect(send(db, '!chance', 'q')).toContain('chat.chanceNone');
    expect(send(db, '!entrar 2', 'r')).toContain('walletChat.reserve');
    expect(send(db, '!reserve 2', 'r')).toBeNull();
    expect(send(db, '!chance', 'q2')).toContain('"tickets":2');
    expect(send(db, '!ranking', 'rank')).toContain('pilot1 (2)');
    expect(send(db, '!retirar 1', 'release')).toContain('walletChat.release');
    expect(send(db, '!retirar 1', 'release')).toBeNull();
    expect(getWalletBalance(db, id)).toBe(1);
    expect(getTicketBalance(db, id, season).tickets).toBe(1);
    expect(verifyAuditChain(db).ok).toBe(true);
  });
  it('prevents delayed participation on either side of pause and refund', async () => {
    const { db, id, season } = await withDraw();
    send(db, '!entrar 2', 'old', T0 + 20);
    expect(controlWalletParticipation(db, season, true, T0 + 30).refunded).toBe(2);
    controlWalletParticipation(db, season, false, T0 + 50);
    for (const time of [25, 40]) {
      expect(send(db, '!entrar', 'delay' + time, T0 + time, T0 + 60)).toContain(
        'walletChat.paused',
      );
      expect(send(db, '!entrar', 'delay' + time, T0 + time, T0 + 61)).toBeNull();
    }
    expect(getWalletBalance(db, id)).toBe(2);
    expect(send(db, '!entrar', 'new', T0 + 70)).toContain('walletChat.reserve');
    expect(send(db, '!retirar', 'stale', T0 + 26, T0 + 80)).toContain('walletChat.paused');
    expect(getTicketBalance(db, id, season).tickets).toBe(1);
  });
  it('keeps reservations open during earning pauses while still enforcing viewer blocks', async () => {
    const { db, id, selected } = await withDraw();
    send(db, '!reserve', 'held', T0 + 20);
    setEarningControl(db, 'tickets', false, 'owner', T0 + 30);
    const points = getQpBalance(db, id);
    expect(send(db, '!reserve', 'paused', T0 + 32)).toContain('walletChat.reserve');
    expect(send(db, '!release', 'released', T0 + 35)).toContain('walletChat.release');
    setEarningControl(db, 'tickets', true, 'owner', T0 + 50);
    expect(send(db, '!reserve', 'delay', T0 + 40, T0 + 60)).toContain('walletChat.reserve');
    expect(getQpBalance(db, id)).toEqual(points);
    setViewerBlocked(db, 'pilot1', true, T0 + 65, selected.twitchUserId);
    expect(send(db, '!release 2', 'free', T0 + 70)).toContain('walletChat.release');
    expect(send(db, '!reserve', 'blocked', T0 + 71)).toContain('walletChat.refused');
    expect(getWalletBalance(db, id)).toBe(2);
  });
  it('never applies a future-dated command on replay and refuses arrivals at cutoff', async () => {
    const { db, id } = await withDraw();
    expect(send(db, '!reserve', 'future', T0 + 200, T0 + 100)).toBeNull();
    expect(send(db, '!reserve', 'future', T0 + 200, T0 + 300)).toBeNull();
    expect(send(db, '!reserve', 'cutoff', cutoff - 1, cutoff)).toContain('walletChat.refused');
    expect(getWalletBalance(db, id)).toBe(2);
    expect(receipts(db).filter((r) => r.outcome === 'ignored')).toHaveLength(2);
  });
});
