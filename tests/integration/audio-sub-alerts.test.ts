import { describe, expect, it } from 'vitest';
import {
  AudioFrameGate,
  audioGain,
  DEFAULT_AUDIO_SETTINGS,
  isMusicLoop,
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
    const { alerts } = subAlertsSince(db, start);
    const events = subAlertAudioEvents(
      alerts.map((alert) => ({ alert, at: 1100 })),
      'demo-db',
    );
    const frame = feed.sample(null, null, null, false, events, [], 1100);
    expect(gate.accept(frame).map((e) => e.cue)).toEqual(['subs.boost', 'subs.legendary']);
    expect(frame.loops).toEqual([]);
    expect(gate.accept(feed.sample(null, null, null, false, events, [], 1200))).toEqual([]);
    expect(feed.sample(null, null, null, false, events, [], 2700).events).toEqual([]);
    feed.reset();
    expect(gate.accept(feed.sample(null, null, null, false, [], [], 2800))).toEqual([]);
    expect(gate.accept(feed.sample(null, null, null, false, events, [], 2801))).toEqual([]);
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
