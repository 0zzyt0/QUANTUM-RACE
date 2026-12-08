import {
  AUDIO_CUES,
  AudioFrameGate,
  type AudioFrame,
  audioGain,
  DEFAULT_AUDIO_SETTINGS,
  type AudioCue,
  type AudioSettings,
} from '@quantum-race/shared';

import { api } from './api';

const STORAGE = 'qr.audio.settings.v1';
const clamp = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value)))
    : fallback;

export function loadAudioSettings(): AudioSettings {
  const d = structuredClone(DEFAULT_AUDIO_SETTINGS);
  try {
    const raw = JSON.parse(
      localStorage.getItem(STORAGE) ?? 'null',
    ) as Partial<AudioSettings> | null;
    if (!raw) return d;
    d.master = clamp(raw.master, d.master);
    d.muted = raw.muted === true;
    if (raw.route === 'desktop' || raw.route === 'obs') d.route = raw.route;
    for (const k of Object.keys(d.buses) as Array<keyof AudioSettings['buses']>) {
      d.buses[k] = clamp(raw.buses?.[k], d.buses[k]);
    }
    for (const k of Object.keys(d.modules) as Array<keyof AudioSettings['modules']>) {
      d.modules[k] = clamp(raw.modules?.[k], d.modules[k]);
    }
  } catch {
    // Invalid settings or unavailable local storage: safe defaults.
  }
  return d;
}

export function saveAudioSettings(settings: AudioSettings): void {
  localStorage.setItem(STORAGE, JSON.stringify(settings));
}

/** Original synthesized test tones, no third-party soundtrack or external URLs.
 * Preview only: no game event or economic action is triggered by this player.
 */
class PreviewPlayer {
  private context: AudioContext | null = null;
  private active = new Set<AudioScheduledSourceNode>();
  private generation = 0;

  async unlock(): Promise<void> {
    const context = (this.context ??= new AudioContext());
    await context.resume();
    if (context.state !== 'running') throw new Error('Audio unavailable');
  }

  stop(): void {
    this.generation++;
    for (const source of this.active) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.active.clear();
  }

  async play(cue: AudioCue, settings: AudioSettings, replace = true): Promise<void> {
    if (replace) this.stop();
    if (this.active.size >= 24) return;
    const generation = this.generation;
    if (!AUDIO_CUES.includes(cue)) return;
    // Manual preview is explicitly local regardless of the future live route.
    const gain = audioGain({ ...settings, route: 'desktop' }, cue, 'desktop');
    if (gain === 0) return;
    const context = (this.context ??= new AudioContext());
    await context.resume();
    if (generation !== this.generation) return;
    if (context.state !== 'running') throw new Error('Audio unavailable');
    const notes =
      cue === 'coin.tails' || cue === 'quiz.incorrect'
        ? [196, 233, 147]
        : cue === 'race.victory' || cue === 'coin.heads' || cue === 'quiz.podium'
          ? [262, 330, 392, 523]
          : cue.includes('countdown')
            ? [660]
            : [220, 330, 440];
    for (const [i, hz] of notes.entries()) {
      const start = context.currentTime + 0.02 + i * 0.16;
      const duration = 0.24;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = hz;
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(gain * 0.2, start + 0.025);
      envelope.gain.linearRampToValueAtTime(0, start + duration);
      oscillator.connect(envelope);
      envelope.connect(context.destination);
      this.active.add(oscillator);
      oscillator.onended = () => {
        this.active.delete(oscillator);
        oscillator.disconnect();
        envelope.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(start + duration + 0.01);
    }
  }
}

export const audioPreview = new PreviewPlayer();

/** One desktop playback authority; no audio is emitted by any OBS source yet. */
class LiveAudio {
  private readonly player = new PreviewPlayer();
  private readonly gate = new AudioFrameGate();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private enabled = false;
  private loopAt = new Map<AudioCue, number>();

  get active(): boolean {
    return this.enabled;
  }

  async enable(): Promise<void> {
    this.disable();
    const generation = this.generation;
    await this.player.unlock();
    if (generation !== this.generation) return;
    this.enabled = true;
    void this.poll(generation);
  }

  reset(): void {
    this.player.stop();
    this.gate.reset();
    this.loopAt.clear();
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.enabled) void this.poll(this.generation);
  }

  disable(): void {
    this.enabled = false;
    this.reset();
  }

  private async poll(generation: number): Promise<void> {
    try {
      const frame = await api<AudioFrame>('audio.frame');
      if (!this.enabled || generation !== this.generation) return;
      const settings = { ...loadAudioSettings(), route: 'desktop' as const };
      const events = this.gate.accept(frame);
      if (settings.muted) {
        this.player.stop();
        this.loopAt.clear();
      } else {
        for (const cue of this.loopAt.keys()) {
          if (!frame.loops.includes(cue)) this.loopAt.delete(cue);
        }
        // Short original motifs, repeated only during the corresponding phase.
        for (const cue of frame.loops) {
          if (frame.now - (this.loopAt.get(cue) ?? -Infinity) >= 2400) {
            this.loopAt.set(cue, frame.now);
            await this.player.play(cue, settings, false);
            if (generation !== this.generation) return;
          }
        }
        for (const event of events.slice(-8)) {
          await this.player.play(event.cue, settings, false);
          if (generation !== this.generation) return;
        }
      }
    } catch {
      this.player.stop();
      this.gate.reset();
      this.loopAt.clear();
    } finally {
      if (this.enabled && generation === this.generation) {
        this.timer = setTimeout(() => void this.poll(generation), 350);
      }
    }
  }
}

export const liveAudio = new LiveAudio();
