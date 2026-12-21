/**
 * Per-type alert sounds (SQP-036) as plain data, so tests can check each one
 * is distinct and short without a browser. `alertSounds.ts` plays them with
 * Web Audio: no files and no URLs.
 */
import type { AlertKind } from './protocol';
import type { SuitOverlayParams } from './params';

export type AlertWave = 'sine' | 'square' | 'sawtooth' | 'triangle';

export interface AlertTone {
  wave: AlertWave;
  /** Start pitch in Hz. */
  hz: number;
  /** Glide target in Hz (a sweep); steady pitch when absent. */
  toHz?: number;
  /** Seconds from the start of the sound. */
  at: number;
  dur: number;
  /** Relative loudness, 0–1, before the volume setting. */
  gain: number;
}

export interface AlertNoise {
  at: number;
  dur: number;
  gain: number;
  /** `highpass` for a click, `lowpass` for a thud. */
  filter: 'highpass' | 'lowpass';
  filterHz: number;
}

export interface AlertSound {
  tones: readonly AlertTone[];
  noise?: readonly AlertNoise[];
}

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

const tone = (wave: AlertWave, note: number, at: number, dur: number, gain: number): AlertTone => ({
  wave,
  hz: midi(note),
  at,
  dur,
  gain,
});

/**
 * - follow: soft 2-note rising chime;
 * - sub: bright 3-note major arpeggio;
 * - resub: the sub arpeggio and a high 4th note, a small fanfare;
 * - gift_sub: a fast sparkle cascade of 6 bell notes;
 * - bits: a coin "ka-ching", 2 quick blips and a click;
 * - raid: a low warp sweep with a rumble, then an impact.
 */
export const ALERT_SOUNDS: Record<AlertKind, AlertSound> = {
  follow: {
    tones: [tone('sine', 76, 0, 0.3, 0.55), tone('sine', 83, 0.14, 0.46, 0.55)],
  },
  sub: {
    tones: [
      tone('triangle', 72, 0, 0.3, 0.5),
      tone('triangle', 76, 0.1, 0.3, 0.5),
      tone('triangle', 79, 0.2, 0.6, 0.55),
    ],
  },
  resub: {
    tones: [
      tone('triangle', 72, 0, 0.26, 0.45),
      tone('triangle', 76, 0.09, 0.26, 0.45),
      tone('triangle', 79, 0.18, 0.3, 0.45),
      tone('triangle', 84, 0.3, 0.7, 0.55),
      tone('square', 84, 0.3, 0.5, 0.08),
    ],
  },
  gift_sub: {
    tones: [84, 88, 91, 96, 91, 100].map((n, i) => tone('sine', n, i * 0.08, 0.32, 0.4)),
  },
  bits: {
    tones: [tone('square', 83, 0, 0.08, 0.22), tone('square', 88, 0.08, 0.4, 0.22)],
    noise: [{ at: 0, dur: 0.03, gain: 0.25, filter: 'highpass', filterHz: 4000 }],
  },
  raid: {
    tones: [
      { wave: 'sawtooth', hz: 70, toHz: 520, at: 0, dur: 0.9, gain: 0.28 },
      { wave: 'sine', hz: 45, at: 0, dur: 1.05, gain: 0.45 },
      tone('triangle', 64, 0.9, 0.45, 0.4),
    ],
    noise: [{ at: 0.9, dur: 0.4, gain: 0.45, filter: 'lowpass', filterHz: 900 }],
  },
};

/** Seconds until the last part of a sound ends. */
export function alertSoundLength(sound: AlertSound): number {
  const ends = [...sound.tones, ...(sound.noise ?? [])].map((p) => p.at + p.dur);
  return Math.max(0, ...ends);
}

/**
 * The page's master gain for a 0–100 volume: squared, so the low end of the
 * scale stays usable, and capped at 0.5 so 100 never clips.
 */
export function alertMasterGain(volume: number): number {
  const v = Math.min(100, Math.max(0, volume)) / 100;
  return 0.5 * v * v;
}

/** Live pages play at their volume; the `demo=1` preview only with `sound=1`. */
export function shouldPlayAlertSound(
  params: Pick<SuitOverlayParams, 'demo' | 'sound' | 'volume'>,
): boolean {
  return params.volume > 0 && (!params.demo || params.sound);
}

/**
 * Where the page fetches the streamer's own sound for `kind` (served by the
 * app with the `alerts` key; `v` changes with the file, so a new file is
 * never read from an old cache).
 */
export function customAlertSoundUrl(kind: AlertKind, token: string, version: string): string {
  const q = new URLSearchParams({ token, v: version });
  return `/alert-sounds/${kind}?${q.toString()}`;
}

/**
 * `<audio>` volume (0–1) for a 0–100 setting, on the same curve as the
 * built-in sounds but a little louder at the top: files are usually
 * mastered quieter than raw oscillators.
 */
export function customAlertVolume(volume: number): number {
  const v = Math.min(100, Math.max(0, volume)) / 100;
  return v * v;
}
