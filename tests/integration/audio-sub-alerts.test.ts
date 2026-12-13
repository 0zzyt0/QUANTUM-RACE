import { describe, expect, it } from 'vitest';
import {
  AudioFrameGate,
  audioGain,
  DEFAULT_AUDIO_SETTINGS,
  isMusicLoop,
  SUB_ALERT_SLOT_MS,
  SUB_ALERTS_KEPT,
  type SubAlert,
} from '@quantum-race/shared';
import { AudioFeed } from '../../apps/desktop/src/main/audio.js';
import {
  advanceSubAlertWindow,
  lastSubEventId,
  simulateSubEvent,
  subAlertAudioEvents,
  subAlertsSince,
} from '../../apps/desktop/src/main/sub-rewards.js';
import { memoryDb, T0 } from '../helpers/db.js';

describe('QR-044/055 combined subscription audio', () => {
  it('passes committed alerts through the desktop feed once without historical replay', async () => {
    const { db } = await memoryDb('demo');
    simulateSubEvent(db, { kind: 'sub', tier: 'tier1' }, T0);
    const start = lastSubEventId(db);
    const feed = new AudioFeed();
    const gate = new AudioFrameGate();
    expect(gate.accept(feed.sample(null, null, null, false, [], [], 1000))).toEqual([]);
    simulateSubEvent(db, { kind: 'gift', tier: 'tier1', quantity: 5 }, T0 + 1);
    simulateSubEvent(db, { kind: 'gift', tier: 'tier1', quantity: 20 }, T0 + 2);
    const generation = 'abcdef123456';
    const { alerts } = subAlertsSince(db, start, generation, { now: 1100, nextFree: 0 });
    const sample = (now: number) =>
      feed.sample(null, null, null, false, subAlertAudioEvents(alerts, generation, now), [], now);
    const frame = sample(1100);
    expect(gate.accept(frame).map((e) => e.cue)).toEqual(['subs.boost']);
    expect(frame.loops).toEqual([]);
    expect(gate.accept(sample(1200))).toEqual([]);
    expect(sample(2700).events).toEqual([]);
    const second = 1100 + SUB_ALERT_SLOT_MS;
    expect(gate.accept(sample(second - 1))).toEqual([]);
    expect(gate.accept(sample(second)).map((e) => e.cue)).toEqual(['subs.legendary']);
    expect(gate.accept(sample(second + 1))).toEqual([]);
    feed.reset();
    expect(gate.accept(sample(second + 2))).toEqual([]);
    expect(gate.accept(sample(second + 3))).toEqual([]);
  });

  it('drains more than ten committed alerts without evicting future slots', async () => {
    const { db } = await memoryDb('demo');
    simulateSubEvent(db, { kind: 'sub', tier: 'tier1' }, T0);
    const state = {
      lastId: lastSubEventId(db),
      generation: 'abcdef123456',
      alerts: [] as SubAlert[],
      nextFree: 0,
    };
    for (let i = 0; i < 25; i++) {
      simulateSubEvent(db, { kind: 'sub', tier: 'tier1' }, T0 + i + 1);
    }
    const ids = new Set<string>();
    const gate = new AudioFrameGate();
    const feed = new AudioFeed();
    gate.accept(feed.sample(null, null, null, false, [], [], 999));
    for (let i = 0; i < 25; i++) {
      const now = 1000 + i * SUB_ALERT_SLOT_MS;
      advanceSubAlertWindow(db, state, now);
      expect(state.alerts.length).toBeLessThanOrEqual(SUB_ALERTS_KEPT);
      const events = subAlertAudioEvents(state.alerts, state.generation, now);
      const accepted = gate.accept(feed.sample(null, null, null, false, events, [], now));
      expect(accepted).toHaveLength(1);
      expect(ids.has(accepted[0]!.id)).toBe(false);
      ids.add(accepted[0]!.id);
    }
    advanceSubAlertWindow(db, state, 1000 + 25 * SUB_ALERT_SLOT_MS);
    expect(state.alerts).toEqual([]);
    expect(ids.size).toBe(25);
    expect(state.lastId).toBe(lastSubEventId(db));
  });

  it('subscription cues are one-shots on the independently adjustable notification bus', () => {
    for (const cue of ['subs.surge', 'subs.boost', 'subs.legendary'] as const) {
      expect(isMusicLoop(cue)).toBe(false);
      expect(audioGain(DEFAULT_AUDIO_SETTINGS, cue, 'obs')).toBeCloseTo(0.392);
      const muted = {
        ...DEFAULT_AUDIO_SETTINGS,
        modules: { ...DEFAULT_AUDIO_SETTINGS.modules, subs: 0 },
      };
      expect(audioGain(muted, cue, 'obs')).toBe(0);
      expect(audioGain(muted, 'race.music', 'obs')).toBeCloseTo(0.288);
    }
  });
});
