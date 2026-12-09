/**
 * QR-055 — sub / gift OBS alerts: built only from committed history after the
 * database was opened, sanitized (anonymous purchaser never named), strict hub.
 */
import { describe, expect, it } from 'vitest';
import { SubAlertHub } from '@quantum-race/overlay-server';
import {
  AUDIO_CUES,
  AudioEventGate,
  SUB_ALERT_SLOT_MS,
  type SubAlert,
  subAlertLevel,
} from '@quantum-race/shared';
import { processTwitchNotice } from '../../apps/desktop/src/main/twitch-events';
import {
  lastSubEventId,
  simulateSubEvent,
  subAlertAudioEvents,
  subAlertsSince,
} from '../../apps/desktop/src/main/sub-rewards';
import { memoryDb, T0 } from '../helpers/db.js';

describe('QR-055 sub alerts', () => {
  it('levels: gifts of 20+ legendary, 5–19 boost, the rest surge', () => {
    expect(subAlertLevel('sub', null)).toBe('surge');
    expect(subAlertLevel('resub', null)).toBe('surge');
    expect(subAlertLevel('gift', 1)).toBe('surge');
    expect(subAlertLevel('gift', 4)).toBe('surge');
    expect(subAlertLevel('gift', 5)).toBe('boost');
    expect(subAlertLevel('gift', 19)).toBe('boost');
    expect(subAlertLevel('gift', 20)).toBe('legendary');
  });

  it('only new committed subs, renewals and bundles; anonymous never named', async () => {
    const { db } = await memoryDb('production');
    const sub = (id: string, uid: string, at: number) =>
      processTwitchNotice(
        db,
        {
          messageId: id,
          sentAt: at,
          event: {
            type: 'channel.subscribe',
            userId: uid,
            login: `u${uid}`,
            displayName: `U${uid}`,
            tier: '1000',
            isGift: false,
          },
        },
        at,
      );
    sub('old', '1', T0);
    const start = lastSubEventId(db); // the app (re)opened here: history is not replayed
    sub('new', '2', T0 + 1);
    processTwitchNotice(
      db,
      {
        messageId: 'g',
        sentAt: T0 + 2,
        event: {
          type: 'channel.subscription.gift',
          userId: null,
          user: null,
          tier: '3000',
          quantity: 25,
          anonymous: true,
        },
      },
      T0 + 2,
    );
    processTwitchNotice(
      db,
      {
        messageId: 'r',
        sentAt: T0 + 3,
        event: {
          type: 'channel.subscribe',
          userId: '3',
          login: 'u3',
          displayName: 'U3',
          tier: '3000',
          isGift: true,
        },
      },
      T0 + 3,
    );
    const { alerts, lastId } = subAlertsSince(db, start, 'g1', { now: T0, nextFree: 0 });
    expect(alerts.map((a) => [a.kind, a.name, a.level, a.tier, a.quantity])).toEqual([
      ['sub', 'U2', 'surge', 1, null],
      ['gift', null, 'legendary', 3, 25],
    ]);
    expect(JSON.stringify(alerts)).not.toMatch(/userId|twitch|message/);
    expect(subAlertsSince(db, lastId, 'g1', { now: T0, nextFree: 0 }).alerts).toEqual([]);
    const hub = new SubAlertHub(() => T0);
    hub.update({ mode: 'production', alerts });
    expect(hub.current().alerts).toHaveLength(2);
    // Strict: a named-less sub or extra keys are refused.
    expect(() =>
      hub.update({ mode: 'production', alerts: [{ ...alerts[0]!, name: null }] }),
    ).toThrow(/invalid/);
    expect(() =>
      hub.update({ mode: 'production', alerts: [{ ...alerts[0]!, userId: 1 } as never] }),
    ).toThrow(/invalid/);
  });

  it('DEMO simulations produce alerts too', async () => {
    const { db } = await memoryDb('demo');
    const start = lastSubEventId(db);
    simulateSubEvent(db, { kind: 'gift', tier: 'tier1', quantity: 10 }, T0);
    simulateSubEvent(db, { kind: 'resub', tier: 'tier2' }, T0 + 1);
    const { alerts } = subAlertsSince(db, start, 'g2', { now: T0, nextFree: 0 });
    expect(alerts.map((a) => [a.kind, a.level])).toEqual([
      ['gift', 'boost'],
      ['resub', 'surge'],
    ]);
    expect(alerts[1]!.months).toBeGreaterThan(0);
  });
});

describe('QR-055 subscription cues (QR-044 contract)', () => {
  it('one stable one-shot cue per alert, by level, inside the shared contract', async () => {
    const { db } = await memoryDb('demo');
    const start = lastSubEventId(db);
    simulateSubEvent(db, { kind: 'gift', tier: 'tier1', quantity: 20 }, T0);
    simulateSubEvent(db, { kind: 'sub', tier: 'tier1' }, T0 + 1);
    const { alerts } = subAlertsSince(db, start, 'gen1', { now: 5_000, nextFree: 0 });
    const ev = subAlertAudioEvents(alerts, 'gen1', 100_000);
    expect(ev.map((e) => e.cue)).toEqual(['subs.legendary', 'subs.surge']);
    for (const e of ev) expect(AUDIO_CUES).toContain(e.cue);
    expect(new Set(ev.map((e) => e.id)).size).toBe(2);
    expect(subAlertAudioEvents(alerts, 'gen1', 100_000)).toEqual(ev);
    expect(typeof AudioEventGate).toBe('function');
  });
});

describe('QR-055 review S1–S3', () => {
  const sub = (
    db: Parameters<typeof processTwitchNotice>[0],
    id: string,
    uid: string,
    at: number,
  ) =>
    processTwitchNotice(
      db,
      {
        messageId: id,
        sentAt: at,
        event: {
          type: 'channel.subscribe',
          userId: uid,
          login: `u${uid}`,
          displayName: `U${uid}`,
          tier: '1000',
          isGift: false,
        },
      },
      at,
    );

  it('S1: ids are namespaced per database generation (row ids repeat across DBs)', async () => {
    const demo = await memoryDb('demo');
    const prod = await memoryDb('production');
    simulateSubEvent(demo.db, { kind: 'sub', tier: 'tier1' }, T0);
    sub(prod.db, 'p1', '9', T0);
    const a = subAlertsSince(demo.db, 0, 'demoGen', { now: T0, nextFree: 0 }).alerts[0]!;
    const b = subAlertsSince(prod.db, 0, 'prodGen', { now: T0, nextFree: 0 }).alerts[0]!;
    expect(a.id.split(':')[1]).toBe(b.id.split(':')[1]); // same row id…
    expect(a.id).not.toBe(b.id); // …different occurrence
  });

  it('S2: one schedule — cards never overlap and each cue starts with its card', async () => {
    const { db } = await memoryDb('production');
    for (let i = 0; i < 3; i++) sub(db, `b${i}`, String(20 + i), T0 + i);
    const { alerts } = subAlertsSince(db, 0, 'g', { now: 1_000, nextFree: 0 });
    expect(alerts.map((a) => a.showAt)).toEqual([
      1_000,
      1_000 + SUB_ALERT_SLOT_MS,
      1_000 + 2 * SUB_ALERT_SLOT_MS,
    ]);
    // A later batch starts after the last scheduled card.
    const next = subAlertsSince(db, 0, 'g', {
      now: 2_000,
      nextFree: alerts.at(-1)!.showAt + SUB_ALERT_SLOT_MS,
    });
    expect(next.alerts[0]!.showAt).toBe(1_000 + 3 * SUB_ALERT_SLOT_MS);
    // Audio only for cards that have started, stamped with their start.
    const ev = subAlertAudioEvents(alerts, 'g', 1_000 + SUB_ALERT_SLOT_MS);
    expect(ev.map((e) => e.at)).toEqual([1_000, 1_000 + SUB_ALERT_SLOT_MS]);
  });

  it('S3: the hub refuses incoherent alerts', async () => {
    const { db } = await memoryDb('demo');
    simulateSubEvent(db, { kind: 'gift', tier: 'tier1', quantity: 5 }, T0);
    simulateSubEvent(db, { kind: 'sub', tier: 'tier2' }, T0 + 1);
    const { alerts } = subAlertsSince(db, 0, 'g', { now: T0, nextFree: 0 });
    const [gift, s] = alerts as [SubAlert, SubAlert];
    const hub = new SubAlertHub(() => T0);
    hub.update({ mode: 'demo', alerts });
    const bad: Array<[string, unknown]> = [
      ['mode null with alerts', { mode: null, alerts }],
      ['wrong level', { mode: 'demo', alerts: [{ ...gift, level: 'legendary' }] }],
      ['sub with quantity', { mode: 'demo', alerts: [{ ...s, quantity: 3 }] }],
      ['gift without quantity', { mode: 'demo', alerts: [{ ...gift, quantity: null }] }],
      ['months on a sub', { mode: 'demo', alerts: [{ ...s, months: 4 }] }],
      ['bad kind', { mode: 'demo', alerts: [{ ...s, kind: 'bits' }] }],
      ['out of order', { mode: 'demo', alerts: [s, gift] }],
      ['bad id', { mode: 'demo', alerts: [{ ...s, id: 'a1' }] }],
    ];
    for (const [why, input] of bad)
      expect(() => hub.update(input as never), why).toThrow(/invalid/);
  });
});
