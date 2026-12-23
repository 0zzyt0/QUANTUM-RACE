/**
 * Procedural Web Audio API sound engine for the 3D Golden Coin (Cara o Cruz, SQP-030).
 * Synthesizes an authentic metallic gold coin thumb-flick, mid-air spinning shimmer,
 * landing catch clink, and faction reveal chime — zero external audio files / DMCA-safe.
 * Deterministic seeded LCG PRNG for noise buffer (fully reproducible).
 */
import {
  attachAudioAutoUnlock,
  createOverlayAudioContext,
  scheduleWithAudioContext,
} from './audioUnlock';

class CoinSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private autoUnlockBound = false;
  public muted = false;

  unlock(): boolean {
    if (this.muted || typeof window === 'undefined') return false;
    if (!this.ctx || this.ctx.state === 'closed') {
      const ctx = createOverlayAudioContext();
      if (!ctx) return false;
      this.ctx = ctx;
      const sr = ctx.sampleRate;
      const buf = ctx.createBuffer(1, Math.floor(sr * 0.6), sr);
      const ch = buf.getChannelData(0);
      let s = 20261217;
      for (let i = 0; i < ch.length; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        ch[i] = (s / 4294967296) * 2 - 1;
      }
      this.noiseBuf = buf;
      if (!this.autoUnlockBound) {
        this.autoUnlockBound = true;
        attachAudioAutoUnlock(() => {
          this.unlock();
        });
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        /* autoplay blocked until gesture */
      });
    }
    return true;
  }

  /** Realistic heavy minted gold coin tossed into the air. */
  playCoinToss(): void {
    if (!this.unlock() || !this.ctx) return;
    scheduleWithAudioContext(
      this.ctx,
      (ctx) => {
        const now = ctx.currentTime;

        const master = ctx.createGain();
        master.gain.setValueAtTime(0.52, now);
        master.connect(ctx.destination);

        if (this.noiseBuf) {
          const flick = ctx.createBufferSource();
          flick.buffer = this.noiseBuf;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(4200, now);
          bp.Q.value = 2.6;
          const fg = ctx.createGain();
          fg.gain.setValueAtTime(0.45, now);
          fg.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
          flick.connect(bp);
          bp.connect(fg);
          fg.connect(master);
          flick.start(now);
          flick.stop(now + 0.032);

          const air = ctx.createBufferSource();
          air.buffer = this.noiseBuf;
          const abp = ctx.createBiquadFilter();
          abp.type = 'bandpass';
          abp.frequency.setValueAtTime(480, now + 0.01);
          abp.frequency.exponentialRampToValueAtTime(1650, now + 0.42);
          abp.Q.value = 1.4;
          const ag = ctx.createGain();
          ag.gain.setValueAtTime(0.001, now);
          ag.gain.linearRampToValueAtTime(0.11, now + 0.08);
          ag.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
          air.connect(abp);
          abp.connect(ag);
          ag.connect(master);
          air.start(now);
          air.stop(now + 0.5);
        }

        const spinLfo = ctx.createOscillator();
        const spinLfoGain = ctx.createGain();
        spinLfo.type = 'sine';
        spinLfo.frequency.setValueAtTime(19.5, now);
        spinLfo.frequency.linearRampToValueAtTime(14.0, now + 1.35);
        spinLfoGain.gain.value = 0.24;

        const ringBus = ctx.createGain();
        ringBus.gain.setValueAtTime(0.88, now);
        spinLfo.connect(spinLfoGain);
        spinLfoGain.connect(ringBus.gain);
        ringBus.connect(master);
        spinLfo.start(now);
        spinLfo.stop(now + 1.5);

        const partials: Array<[number, number, number]> = [
          [3180, 0.28, 1.38],
          [5340, 0.22, 1.18],
          [7020, 0.16, 0.95],
          [8840, 0.11, 0.72],
          [11090, 0.07, 0.48],
          [2120, 0.09, 0.55],
        ];

        partials.forEach(([freq, amp, decay]) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.996, now + decay);
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(amp, now + 0.003);
          g.gain.exponentialRampToValueAtTime(0.0008, now + decay);
          osc.connect(g);
          g.connect(ringBus);
          osc.start(now);
          osc.stop(now + decay + 0.04);
        });
      },
      () => this.muted,
    );
  }

  /** Crisp metallic catch/land clink + faction reveal shimmer. */
  playCoinLand(winner: 'uee' | 'vanduul' | null): void {
    if (!this.unlock() || !this.ctx) return;
    scheduleWithAudioContext(
      this.ctx,
      (ctx) => {
        const now = ctx.currentTime;

        const master = ctx.createGain();
        master.gain.setValueAtTime(0.42, now);
        master.connect(ctx.destination);

        const thump = ctx.createOscillator();
        const tg = ctx.createGain();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(160, now);
        thump.frequency.exponentialRampToValueAtTime(52, now + 0.08);
        tg.gain.setValueAtTime(0.32, now);
        tg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        thump.connect(tg);
        tg.connect(master);
        thump.start(now);
        thump.stop(now + 0.11);

        [2960, 5040, 7480].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          g.gain.setValueAtTime(0.14 / (i + 1), now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          osc.connect(g);
          g.connect(master);
          osc.start(now);
          osc.stop(now + 0.24);
        });

        const chord =
          winner === 'uee'
            ? [523.25, 659.25, 783.99, 1046.5]
            : winner === 'vanduul'
              ? [329.63, 392.0, 493.88, 659.25]
              : [440, 587.33];

        chord.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = idx === 0 ? 'triangle' : 'sine';
          const t0 = now + 0.06 + idx * 0.035;
          osc.frequency.setValueAtTime(f, t0);
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(0.11, t0 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);
          osc.connect(g);
          g.connect(master);
          osc.start(t0);
          osc.stop(t0 + 0.58);
        });
      },
      () => this.muted,
    );
  }
}

export const coinAudio = new CoinSoundEngine();
