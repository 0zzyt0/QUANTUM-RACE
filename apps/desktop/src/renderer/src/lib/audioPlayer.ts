import {
  AUDIO_CUES,
  audioGain,
  DEFAULT_AUDIO_SETTINGS,
  type AudioCue,
  type AudioSettings,
} from '@quantum-race/shared';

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

  async play(cue: AudioCue, settings: AudioSettings): Promise<void> {
    this.stop();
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
