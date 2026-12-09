import { describe, expect, it } from 'vitest';
import {
  AudioEventGate,
  AudioFrameGate,
  audioGain,
  DEFAULT_AUDIO_SETTINGS,
  musicDucking,
} from '@quantum-race/shared';

describe('QR-044 audio foundation', () => {
  it('combines mixer gains and silences other routes', () => {
    expect(audioGain(DEFAULT_AUDIO_SETTINGS, 'race.music', 'obs')).toBeCloseTo(0.288);
    expect(audioGain(DEFAULT_AUDIO_SETTINGS, 'race.music', 'desktop')).toBe(0);
    expect(audioGain({ ...DEFAULT_AUDIO_SETTINGS, muted: true }, 'race.music', 'obs')).toBe(0);
  });

  it('does not replay history, future, stale or duplicate events', () => {
    const gate = new AudioEventGate();
    gate.reset('run', 1000);
    const event = { id: 'win', generation: 'run', cue: 'race.victory' as const, at: 1100 };
    expect(gate.accept(event, 1099)).toBe(false);
    expect(gate.accept(event, 1100)).toBe(true);
    expect(gate.accept(event, 1101)).toBe(false);
    expect(gate.accept({ ...event, id: 'old', at: 1000 }, 1101)).toBe(false);
    expect(gate.accept({ ...event, id: 'stale' }, 3000)).toBe(false);
    gate.reset('new', 3000);
    expect(gate.accept({ ...event, at: 3100 }, 3100)).toBe(false);
  });
});

describe('QR-044 interface audio', () => {
  it('is silent by default and independently adjustable', () => {
    expect(audioGain(DEFAULT_AUDIO_SETTINGS, 'ui.click', 'obs')).toBe(0);
    const settings = {
      ...DEFAULT_AUDIO_SETTINGS,
      modules: { ...DEFAULT_AUDIO_SETTINGS.modules, ui: 50 },
    };
    expect(audioGain(settings, 'ui.click', 'obs')).toBeCloseTo(0.28);
    expect(audioGain(settings, 'ui.click', 'desktop')).toBe(0);
  });
});

describe('QR-044 desktop frame gate', () => {
  it('suppresses initial, duplicate, stale and previous-mode occurrences', () => {
    const gate = new AudioFrameGate();
    const event = { id: 'win', generation: 'run', cue: 'race.victory' as const, at: 1100 };
    expect(gate.accept({ epoch: 1, now: 1000, events: [], loops: [] })).toEqual([]);
    expect(gate.accept({ epoch: 1, now: 1100, events: [event], loops: [] })).toEqual([event]);
    expect(gate.accept({ epoch: 1, now: 1101, events: [event], loops: [] })).toEqual([]);
    expect(gate.accept({ epoch: 2, now: 1200, events: [event], loops: [] })).toEqual([]);
    expect(gate.accept({ epoch: 2, now: 1201, events: [event], loops: [] })).toEqual([]);
  });
});

describe('QR-044 NOVA ducking', () => {
  it('only reduces music for a positive speech state and enabled preference', () => {
    expect(musicDucking(DEFAULT_AUDIO_SETTINGS, true)).toBe(0.25);
    expect(musicDucking(DEFAULT_AUDIO_SETTINGS, false)).toBe(1);
    expect(musicDucking({ ...DEFAULT_AUDIO_SETTINGS, duckNova: false }, true)).toBe(1);
  });
});

describe('QR-044 custom cue controls', () => {
  it('scales only the assigned cue and preserves other sounds', () => {
    const settings = { ...DEFAULT_AUDIO_SETTINGS, cueLevels: { 'race.music': 50 } };
    expect(audioGain(settings, 'race.music', 'obs')).toBeCloseTo(0.144);
    expect(audioGain(settings, 'race.victory', 'obs')).toBeCloseTo(0.48);
  });

  it('honors individual mute and zero volume without affecting other cues', () => {
    const settings = {
      ...DEFAULT_AUDIO_SETTINGS,
      cueMuted: { 'race.music': true },
      cueLevels: { 'coin.spin': 0 },
    };
    expect(audioGain(settings, 'race.music', 'obs')).toBe(0);
    expect(audioGain(settings, 'coin.spin', 'obs')).toBe(0);
    expect(audioGain(settings, 'race.victory', 'obs')).toBeCloseTo(0.48);
  });
});

describe('QR-044 configurable NOVA ducking', () => {
  it('supports silence, partial attenuation and no attenuation', () => {
    for (const level of [0, 40, 100]) {
      const settings = { ...DEFAULT_AUDIO_SETTINGS, duckNovaLevel: level };
      expect(musicDucking(settings, true)).toBeCloseTo(level / 100);
      expect(musicDucking(settings, false)).toBe(1);
    }
  });

  it('clamps invalid ranges and retains the legacy default for non-finite values', () => {
    expect(musicDucking({ ...DEFAULT_AUDIO_SETTINGS, duckNovaLevel: -10 }, true)).toBe(0);
    expect(musicDucking({ ...DEFAULT_AUDIO_SETTINGS, duckNovaLevel: 110 }, true)).toBe(1);
    expect(musicDucking({ ...DEFAULT_AUDIO_SETTINGS, duckNovaLevel: NaN }, true)).toBe(0.25);
  });
});
