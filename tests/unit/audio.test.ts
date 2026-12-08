import { describe, expect, it } from 'vitest';
import { AudioEventGate, audioGain, DEFAULT_AUDIO_SETTINGS } from '@quantum-race/shared';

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
