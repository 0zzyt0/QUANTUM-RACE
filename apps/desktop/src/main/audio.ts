import type { ReleasedEvent, CoinOverlayState } from '@quantum-race/overlay-server';
import type { AudioCue, AudioEvent, AudioFrame, BannerPublicState } from '@quantum-race/shared';
import { appNow } from './clock.js';

/** Desktop-only presentation feed. Never controls a game or an award. */
export class AudioFeed {
  private epoch = 0;
  private race: AudioEvent[] = [];
  private coin: CoinOverlayState | null = null;
  private banner: BannerPublicState | null = null;
  private occurrence = 0;
  private coinTick: string | null = null;
  private transitions: AudioEvent[] = [];

  reset(): void {
    this.epoch++;
    this.race = [];
    this.transitions = [];
    this.coin = null;
    this.banner = null;
    this.coinTick = null;
  }

  released(e: ReleasedEvent): void {
    const cues: Partial<Record<ReleasedEvent['event']['type'], AudioCue>> = {
      countdown: 'race.countdown',
      launch: 'race.launch',
      overtake: 'race.overtake',
      asteroid_collision: 'race.impact',
      shield_damage: 'race.impact',
      engine_failure: 'race.impact',
      ship_eliminated: 'race.impact',
      quantum_boost: 'race.overtake',
      storm_critical: 'race.storm',
      final_jump: 'race.final',
      winner_revealed: 'race.victory',
    };
    const cue =
      e.event.type === 'phase' && e.event.phase === 'briefing' ? 'race.intro' : cues[e.event.type];
    if (!cue) return;
    this.race.push({ id: e.event.id, generation: e.sessionId, cue, at: appNow() });
    this.race = this.race.slice(-128);
  }

  private emit(cue: AudioCue, now: number): void {
    this.transitions.push({
      id: `audio:${this.epoch}:${++this.occurrence}`,
      generation: String(this.epoch),
      cue,
      at: now,
    });
    this.transitions = this.transitions.slice(-64);
  }

  sample(
    coin: CoinOverlayState | null,
    banner: BannerPublicState | null,
    raceId: string | null,
    racePlaying: boolean,
    quizEvents: AudioEvent[],
    quizLoops: AudioCue[],
    now = appNow(),
  ): AudioFrame {
    const previousCoin = this.coin;
    const previousBanner = this.banner;
    this.coin = coin;
    this.banner = banner;
    if (
      previousCoin &&
      coin &&
      coin.roundId &&
      (previousCoin.roundId !== coin.roundId || previousCoin.phase !== coin.phase)
    ) {
      if (coin.phase === 'voting') this.emit('coin.open', now);
      if (coin.phase === 'spinning') this.emit('coin.spin', now);
      if (coin.phase === 'result' && coin.landOn) {
        this.emit(coin.landOn === 'heads' ? 'coin.heads' : 'coin.tails', now);
      }
      if (coin.phase === 'tie') this.emit('coin.tie', now);
      if (coin.phase === 'no_votes') this.emit('coin.cancel', now);
      if (['cancelled', 'paused', 'failed'].includes(coin.phase)) this.emit('coin.cancel', now);
    }
    if (coin?.phase === 'voting' && coin.roundId && coin.closesAt !== null) {
      const remaining = Math.ceil((coin.closesAt - coin.serverNow) / 1000);
      if (remaining >= 1 && remaining <= 5) {
        const key = `${coin.roundId}:${remaining}`;
        if (key !== this.coinTick) {
          this.coinTick = key;
          this.emit('coin.countdown', now);
        }
      }
    } else {
      this.coinTick = null;
    }
    if (previousBanner && banner) {
      if (previousBanner.visible !== banner.visible) {
        this.emit(banner.visible ? 'giveaway.banner' : 'giveaway.hide', now);
      }
      if (previousBanner.phase !== banner.phase) {
        if (banner.phase === 'open') this.emit('giveaway.open', now);
        if (banner.phase === 'closed') this.emit('giveaway.close', now);
      }
    }
    const loops: AudioCue[] = [...quizLoops];
    if (racePlaying) loops.push('race.music');
    if (coin?.phase === 'voting') loops.push('coin.voting');
    this.race = this.race.filter((e) => now - e.at <= 1500 && e.generation === raceId);
    this.transitions = this.transitions.filter((e) => now - e.at <= 1500);
    return {
      epoch: this.epoch,
      now,
      events: [...this.race, ...this.transitions, ...quizEvents].filter(
        (e) => e.at <= now && now - e.at <= 1500,
      ),
      loops,
    };
  }
}
