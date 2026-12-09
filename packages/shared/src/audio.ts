/** QR-044: presentation-only audio contract. No viewer data or economic commands. */
export const AUDIO_CUES = [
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
export type AudioModule = 'race' | 'coin' | 'giveaway' | 'quiz' | 'subs';
export type AudioBus = 'music' | 'sfx' | 'notification';
export type AudioRoute = 'desktop' | 'obs';

export interface AudioSettings {
  master: number;
  muted: boolean;
  route: AudioRoute;
  buses: Record<AudioBus, number>;
  modules: Record<AudioModule, number>;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  master: 80,
  muted: false,
  route: 'obs',
  buses: { music: 45, sfx: 75, notification: 70 },
  modules: { race: 80, coin: 65, giveaway: 55, quiz: 75, subs: 70 },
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
  return cueModule(cue) === 'giveaway' || cueModule(cue) === 'subs' ? 'notification' : 'sfx';
}

export function audioGain(settings: AudioSettings, cue: AudioCue, route: AudioRoute): number {
  if (settings.muted || settings.route !== route) return 0;
  const level = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(100, n)) / 100 : 0);
  return (
    level(settings.master) *
    level(settings.buses[cueBus(cue)]) *
    level(settings.modules[cueModule(cue)])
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
