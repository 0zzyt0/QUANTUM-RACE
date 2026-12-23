import {
  attachAudioAutoUnlock,
  createOverlayAudioContext,
  scheduleWithAudioContext,
} from './audioUnlock';

/**
 * Procedural Web Audio SFX for the OBS Giveaway Winner Roulette (`SQP-055` / `SQP-067`).
 * Zero external audio files; auto-resumes suspended AudioContexts cleanly.
 */
export class GiveawayRouletteAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private disposed = false;
  private detachUnlock: (() => void) | null = null;

  constructor() {
    this.detachUnlock = attachAudioAutoUnlock(() => {
      if (!this.muted && !this.disposed) this.unlock();
    });
  }

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  unlock() {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        /* autoplay blocked until gesture */
      });
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = createOverlayAudioContext();
    }
    return this.ctx;
  }

  private run(fn: (ctx: AudioContext) => void) {
    if (this.muted || this.disposed) return;
    scheduleWithAudioContext(this.ensureContext(), fn, () => this.muted || this.disposed);
  }

  /** Crisp roulette peg tick whose pitch tightens slightly at higher wheel speeds. */
  playPegTick(speedNorm: number) {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const clamped = Math.max(0, Math.min(1, speedNorm));

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = 620 + clamped * 340;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.036);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.11 + (1 - clamped) * 0.06, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.048);
    });
  }

  /** Celebratory golden fanfare chord when the roulette locks onto the official winner. */
  playWinnerFanfare() {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];

      notes.forEach((freq, idx) => {
        const start = now + idx * 0.055;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx < 3 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.14, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.95);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 1.0);
      });
    });
  }

  dispose() {
    this.disposed = true;
    this.detachUnlock?.();
    this.detachUnlock = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        /* ignore close error */
      });
      this.ctx = null;
    }
  }
}
