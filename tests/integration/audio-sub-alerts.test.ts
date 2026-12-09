import { describe, expect, it } from 'vitest';
import {
  AudioFrameGate,
  audioGain,
  DEFAULT_AUDIO_SETTINGS,
  isMusicLoop,
  SUB_ALERT_SLOT_MS,
} from '@quantum-race/shared';
import { AudioFeed } from '../../apps/desktop/src/main/audio.js';
import {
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
