/** QR-044: presentation-only audio contract. No viewer data or economic commands. */
export const AUDIO_CUES = [
  'ui.click',
  'ui.navigate',
  'ui.success',
  'ui.error',
  'race.intro',
  'race.countdown',
  'race.launch',
  'race.music',
  'race.overtake',
  'race.impact',
  'race.storm',
  'race.final',
  'race.victory',
  'coin.open',
  'coin.voting',
  'coin.countdown',
  'coin.spin',
  'coin.heads',
  'coin.tails',
  'coin.tie',
  'coin.cancel',
  'giveaway.open',
  'giveaway.close',
  'giveaway.banner',
  'giveaway.hide',
  'quiz.question_shown',
  'quiz.countdown_tick',
  'quiz.answer_locked',
  'quiz.ship_eliminated',
  'quiz.round_survivors',
  'quiz.welcome',
  'quiz.question',
  'quiz.countdown',
  'quiz.correct',
  'quiz.incorrect',
  'quiz.elimination',
  'quiz.podium',
  'quiz.end',
  'subs.surge',
  'subs.boost',
  'subs.legendary',
] as const;

export type AudioCue = (typeof AUDIO_CUES)[number];
export type AudioModule = 'race' | 'coin' | 'giveaway' | 'quiz' | 'ui' | 'subs';
export type AudioBus = 'music' | 'sfx' | 'notification';
export type AudioRoute = 'desktop' | 'obs';

export interface AudioSettings {
  master: number;
  muted: boolean;
  duckNova: boolean;
  duckNovaLevel?: number;
  route: AudioRoute;
  buses: Record<AudioBus, number>;
  modules: Record<AudioModule, number>;
  cueLevels?: Partial<Record<AudioCue, number>>;
  cueMuted?: Partial<Record<AudioCue, boolean>>;
  fadeMs?: number;
  outputDevice?: string;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  master: 80,
  muted: false,
  duckNova: true,
  route: 'obs',
  buses: { music: 45, sfx: 75, notification: 70 },
  modules: { race: 80, coin: 65, giveaway: 55, quiz: 75, ui: 0, subs: 70 },
};

export function cueModule(cue: AudioCue): AudioModule {
  return cue.split('.')[0] as AudioModule;
}

export function cueBus(cue: AudioCue): AudioBus {
  if (
    cue === 'race.music' ||
    cue === 'coin.voting' ||
    cue === 'quiz.question' ||
    cue === 'quiz.welcome'
  ) {
    return 'music';
  }
  return ['giveaway', 'ui', 'subs'].includes(cueModule(cue)) ? 'notification' : 'sfx';
}

export function audioGain(settings: AudioSettings, cue: AudioCue, route: AudioRoute): number {
  if (settings.muted || settings.route !== route || settings.cueMuted?.[cue]) return 0;
  const level = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(100, n)) / 100 : 0);
  return (
    level(settings.master) *
    level(settings.buses[cueBus(cue)]) *
    level(settings.modules[cueModule(cue)]) *
    level(settings.cueLevels?.[cue] ?? 100)
  );
}

/** Only already released presentation events are allowed to reach this interface. */
export interface AudioEvent {
  id: string;
  generation: string;
  cue: AudioCue;
  /** Timestamp on the SAME authoritative timeline as the supplied clock. */
  at: number;
}

/** Bounded, fail-closed one-shot gate. A generation change requires explicit reset.
 * A newly attached consumer suppresses historical events, even when still visible.
 */
export class AudioEventGate {
  private generation: string | null = null;
  private since = Infinity;
  private seen = new Set<string>();

  reset(generation: string, now: number): void {
    this.generation = generation;
    this.since = Number.isFinite(now) ? now : Infinity;
    this.seen.clear();
  }

  accept(event: AudioEvent, now: number): boolean {
    if (
      event.generation !== this.generation ||
      !Number.isFinite(event.at) ||
      !Number.isFinite(now) ||
      event.at <= this.since ||
      event.at > now ||
      now - event.at > 1500 ||
      !AUDIO_CUES.includes(event.cue) ||
      !event.id ||
      event.id.length > 200 ||
      this.seen.has(event.id) ||
      this.seen.size >= 10000
    ) {
      return false;
    }
    this.seen.add(event.id);
    return true;
  }
}

/** A read-only presentation sample; loops are phase intents, not historical cues. */
export interface AudioFrame {
  epoch: number;
  now: number;
  events: AudioEvent[];
  loops: AudioCue[];
  novaSpeaking?: boolean;
}

export function isMusicLoop(cue: AudioCue): boolean {
  return cueBus(cue) === 'music';
}

/** Consume only fresh occurrences; initial attachment and mode changes are silent. */
export class AudioFrameGate {
  private epoch: number | null = null;
  private since = Infinity;
  private seen = new Map<string, number>();

  reset(): void {
    this.epoch = null;
    this.seen.clear();
  }

  accept(frame: AudioFrame): AudioEvent[] {
    if (!Number.isFinite(frame.now)) return [];
    if (this.epoch !== frame.epoch) {
      this.epoch = frame.epoch;
      this.since = frame.now;
      this.seen.clear();
      return [];
    }
    for (const [id, at] of this.seen) {
      if (frame.now - at > 3000) this.seen.delete(id);
    }
    const accepted: AudioEvent[] = [];
    for (const event of frame.events) {
      if (
        event.at <= this.since ||
        event.at > frame.now ||
        frame.now - event.at > 1500 ||
        !Number.isFinite(event.at) ||
        !AUDIO_CUES.includes(event.cue) ||
        isMusicLoop(event.cue) ||
        this.seen.has(event.id) ||
        this.seen.size >= 10000
      ) {
        continue;
      }
      this.seen.set(event.id, event.at);
      accepted.push(event);
    }
    return accepted;
  }
}

/** Only a fresh, positive bridge observation reduces music volume. */
export function musicDucking(settings: AudioSettings, speaking: boolean): number {
  if (!settings.duckNova || !speaking) return 1;
  const level = settings.duckNovaLevel ?? 25;
  return Number.isFinite(level) ? Math.max(0, Math.min(100, level)) / 100 : 0.25;
}
