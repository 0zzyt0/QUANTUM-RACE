/**
 * QR-055 — sub / gift OBS alerts: built only from committed history after the
 * database was opened, sanitized (anonymous purchaser never named), strict hub.
 */
import { describe, expect, it } from 'vitest';
import { SubAlertHub } from '@quantum-race/overlay-server';
import { AUDIO_CUES, AudioEventGate, subAlertLevel } from '@quantum-race/shared';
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
    const { alerts, lastId } = subAlertsSince(db, start);
    expect(alerts.map((a) => [a.kind, a.name, a.level, a.tier, a.quantity])).toEqual([
      ['sub', 'U2', 'surge', 1, null],
      ['gift', null, 'legendary', 3, 25],
    ]);
    expect(JSON.stringify(alerts)).not.toMatch(/userId|twitch|message/);
    expect(subAlertsSince(db, lastId).alerts).toEqual([]);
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
    const { alerts } = subAlertsSince(db, start);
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
    const { alerts } = subAlertsSince(db, start);
    const ev = subAlertAudioEvents(
      alerts.map((alert) => ({ alert, at: 5_000 })),
      'gen-1',
    );
    expect(ev.map((e) => e.cue)).toEqual(['subs.legendary', 'subs.surge']);
    for (const e of ev) expect(AUDIO_CUES).toContain(e.cue);
    expect(new Set(ev.map((e) => e.id)).size).toBe(2);
    expect(
      subAlertAudioEvents(
        alerts.map((alert) => ({ alert, at: 5_000 })),
        'gen-1',
      ),
    ).toEqual(ev);
    expect(typeof AudioEventGate).toBe('function');
  });
});
