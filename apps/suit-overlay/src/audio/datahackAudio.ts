import {
  attachAudioAutoUnlock,
  createOverlayAudioContext,
  scheduleWithAudioContext,
} from './audioUnlock';

/**
 * Procedural Web Audio SFX for DataHack Quantum-OS (`SQP-065` / `SQP-067`).
 * Zero external audio assets; auto-resumes suspended AudioContexts cleanly.
 */
export class DataHackAudio {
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
        /* autoplay blocked until user interaction */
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

  /** Terminal packet chirp when a chat `!hack` attempt lands. */
  playPacketBeep(matched: boolean) {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = matched ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(matched ? 880 : 210, now);
      osc.frequency.exponentialRampToValueAtTime(matched ? 1320 : 120, now + 0.09);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(matched ? 0.12 : 0.075, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    });
  }

  /** Crisp 3-pulse key injection burst when `!letra` unlocks disk sectors. */
  playKeyInject() {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const freqs = [587.33, 783.99, 1174.66];

      freqs.forEach((f, idx) => {
        const start = now + idx * 0.045;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.11, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.15);
      });
    });
  }

  /** Futuristic harmonic vault-unlock chord when the prize disk decrypts. */
  playVaultUnlocked() {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const notes = [440, 554.37, 659.25, 880, 1108.73, 1318.51];

      notes.forEach((freq, idx) => {
        const start = now + idx * 0.05;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx < 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.13, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.85);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.9);
      });
    });
  }

  /** Low firewall lockdown pulse when the round ends without a winner. */
  playFirewallLock() {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const notes = [240, 175];

      notes.forEach((freq, idx) => {
        const start = now + idx * 0.12;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, start);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.72, start + 0.18);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.09, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.24);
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
