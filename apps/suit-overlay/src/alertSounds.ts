/**
 * Plays the alert sounds (SQP-036): the streamer's own file for a kind when
 * the app has one, otherwise the built-in sound of `alertSoundData.ts`
 * (100 % Web Audio, no files, no external URLs). OBS captures both from the
 * browser source like any page audio (OBS allows autoplay; a normal browser
 * tab stays silent until it is clicked once).
 */
import type { AlertKind } from './protocol';
import {
  ALERT_SOUNDS,
  alertMasterGain,
  customAlertSoundUrl,
  customAlertVolume,
} from './alertSoundData';

import {
  attachAudioAutoUnlock,
  createOverlayAudioContext,
  scheduleWithAudioContext,
} from './audio/audioUnlock';

export { shouldPlayAlertSound } from './alertSoundData';

let shared: AudioContext | null = null;
let autoUnlockBound = false;

function audioContext(): AudioContext | null {
  if (shared && shared.state !== 'closed') return shared;
  shared = createOverlayAudioContext();
  if (shared && !autoUnlockBound) {
    autoUnlockBound = true;
    attachAudioAutoUnlock(() => {
      if (shared && shared.state === 'suspended') {
        void shared.resume().catch(() => {
          /* autoplay blocked until gesture */
        });
      }
    });
  }
  return shared;
}

/** Proactively wakes the shared alerts `AudioContext` (OBS / browser gesture). */
export function unlockAlertAudio(): void {
  const ctx = audioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {
      /* autoplay blocked until gesture */
    });
  }
}

/** Shapes one part: a fast attack, then an exponential fade to silence. */
function envelope(ctx: AudioContext, out: AudioNode, at: number, dur: number, gain: number) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(out);
  return g;
}

/**
 * Plays the sound of `kind`. Never throws: a page without audio (or one a
 * browser has not unlocked yet) just stays silent.
 */
export function playAlertSound(kind: AlertKind, volume: number): void {
  const master = alertMasterGain(volume);
  if (master <= 0) return;
  try {
    const ctx = audioContext();
    if (!ctx) return;
    scheduleWithAudioContext(ctx, (liveCtx) => {
      const out = liveCtx.createGain();
      out.gain.value = master;
      out.connect(liveCtx.destination);
      const t0 = liveCtx.currentTime + 0.02;
      const sound = ALERT_SOUNDS[kind];

      for (const p of sound.tones) {
        const osc = liveCtx.createOscillator();
        osc.type = p.wave;
        osc.frequency.setValueAtTime(p.hz, t0 + p.at);
        if (p.toHz) osc.frequency.exponentialRampToValueAtTime(p.toHz, t0 + p.at + p.dur);
        osc.connect(envelope(liveCtx, out, t0 + p.at, p.dur, p.gain));
        osc.start(t0 + p.at);
        osc.stop(t0 + p.at + p.dur + 0.05);
      }

      for (const n of sound.noise ?? []) {
        const frames = Math.max(1, Math.ceil(liveCtx.sampleRate * n.dur));
        const buffer = liveCtx.createBuffer(1, frames, liveCtx.sampleRate);
        const data = buffer.getChannelData(0);
        // Audio texture only, never game state: no CSPRNG needed here.
        for (let i = 0; i < frames; i++) data[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1;
        const src = liveCtx.createBufferSource();
        src.buffer = buffer;
        const filter = liveCtx.createBiquadFilter();
        filter.type = n.filter;
        filter.frequency.value = n.filterHz;
        src.connect(filter);
        filter.connect(envelope(liveCtx, out, t0 + n.at, n.dur, n.gain));
        src.start(t0 + n.at);
        src.stop(t0 + n.at + n.dur + 0.05);
      }
    });
  } catch {
    // Audio is a nicety: never break the alert over it.
  }
}

/** The custom sound playing now: a new alert cuts it short. */
let current: HTMLAudioElement | null = null;

/**
 * Plays the streamer's file for `kind`, from this app's overlay server. If
 * the file cannot be played (removed, or a codec this browser lacks), the
 * built-in sound plays instead.
 */
export function playCustomAlertSound(
  kind: AlertKind,
  token: string,
  version: string,
  volume: number,
): void {
  const level = customAlertVolume(volume);
  if (level <= 0) return;
  try {
    current?.pause();
    const audio = new Audio(customAlertSoundUrl(kind, token, version));
    audio.volume = level;
    current = audio;
    let fellBack = false;
    const fallback = () => {
      if (fellBack || current !== audio) return;
      fellBack = true;
      playAlertSound(kind, volume);
    };
    audio.addEventListener('error', fallback, { once: true });
    audio.play().catch((e: unknown) => {
      // Autoplay refusals stay silent, as for the built-in sounds.
      if (!(e instanceof DOMException && e.name === 'NotAllowedError')) fallback();
    });
  } catch {
    playAlertSound(kind, volume);
  }
}
