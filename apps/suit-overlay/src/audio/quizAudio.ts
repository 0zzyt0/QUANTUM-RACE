/**
 * Procedural TV Game-Show Web Audio SFX for SC Quiz! (`SQP-069`).
 * Zero external files; auto-resumes suspended AudioContexts cleanly for OBS.
 */
export class QuizTvAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private disposed = false;
  private detachUnlock: (() => void) | null = null;

  constructor() {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const wake = () => {
        if (!this.muted && !this.disposed) this.unlock();
      };
      const onVis = () => {
        if (document.visibilityState === 'visible') wake();
      };
      window.addEventListener('pointerdown', wake, { passive: true });
      window.addEventListener('keydown', wake, { passive: true });
      window.addEventListener('touchstart', wake, { passive: true });
      document.addEventListener('visibilitychange', onVis, { passive: true });
      this.detachUnlock = () => {
        window.removeEventListener('pointerdown', wake);
        window.removeEventListener('keydown', wake);
        window.removeEventListener('touchstart', wake);
        document.removeEventListener('visibilitychange', onVis);
      };
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  unlock() {
    if (this.disposed || typeof window === 'undefined') return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        /* autoplay policy blocked until gesture */
      });
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed || typeof window === 'undefined') return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  private run(fn: (ctx: AudioContext) => void) {
    if (this.muted || this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state === 'closed') return;
    if (ctx.state === 'running') {
      fn(ctx);
      return;
    }
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (!this.muted && !this.disposed && ctx.state === 'running') fn(ctx);
        })
        .catch(() => {
          /* autoplay blocked */
        });
    }
  }

  /** Energetic TV broadcast stinger when a new question (or visual round) appears. */
  playQuestionIntro(isVisualRound: boolean) {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const notes = isVisualRound
        ? [392.0, 523.25, 659.25, 783.99, 1046.5]
        : [329.63, 440.0, 587.33];
      notes.forEach((freq, i) => {
        const start = now + i * 0.055;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = isVisualRound ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.11, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.36);
      });
    });
  }

  /** Studio countdown tick during the last 5 seconds. */
  playCountdownTick(urgent: boolean) {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(urgent ? 980 : 720, now);
      osc.frequency.exponentialRampToValueAtTime(urgent ? 440 : 360, now + 0.06);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(urgent ? 0.12 : 0.08, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.09);
    });
  }

  /** Dramatic answers-locked bass lock chime on `safety_delay`. */
  playAnswersLocked() {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.28);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    });
  }

  /** Celebratory TV reveal chord when the correct letter lights up. */
  playRevealFanfare(finalWin = false) {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const notes = finalWin
        ? [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98]
        : [440.0, 554.37, 659.25, 880.0];
      notes.forEach((freq, i) => {
        const start = now + i * 0.06;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = i < 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.13, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + (finalWin ? 0.95 : 0.62));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + (finalWin ? 1.0 : 0.66));
      });
    });
  }

  dispose() {
    this.disposed = true;
    this.detachUnlock?.();
    this.detachUnlock = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        /* ignore */
      });
      this.ctx = null;
    }
  }
}
