import {
  attachAudioAutoUnlock,
  createOverlayAudioContext,
  scheduleWithAudioContext,
} from '../../audio/audioUnlock';
import { createMiningRng } from './mining3dModels';

/**
 * Procedural Web Audio synthesizer for Minería Loca 3D PBR (`SQP-053` / `SQP-067`).
 * Generates realistic mining laser hum, thunderous Quantanium detonations,
 * shimmering Gold Nugget chords, and empty rock fractures with zero external assets.
 * Auto-resumes suspended AudioContexts cleanly for OBS browser sources.
 */
export class Mining3DAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private disposed = false;
  private laserWanted = false;
  private laserGain: GainNode | null = null;
  private laserOscA: OscillatorNode | null = null;
  private laserOscB: OscillatorNode | null = null;
  private detachUnlock: (() => void) | null = null;

  constructor() {
    this.detachUnlock = attachAudioAutoUnlock(() => {
      if (!this.muted && !this.disposed) this.unlock();
    });
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.stopLaserHum();
    }
  }

  unlock() {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        /* autoplay policy blocked until gesture */
      });
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = createOverlayAudioContext();
      this.noiseBuffer = null;
    }
    if (!this.noiseBuffer && this.ctx) {
      const sampleRate = this.ctx.sampleRate;
      const len = Math.floor(sampleRate * 2.0);
      const buf = this.ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      const rng = createMiningRng(0x5011d99);
      for (let i = 0; i < len; i++) {
        data[i] = rng() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    return this.ctx;
  }

  private run(fn: (ctx: AudioContext) => void) {
    if (this.muted || this.disposed) return;
    scheduleWithAudioContext(this.ensureContext(), fn, () => this.muted || this.disposed);
  }

  startLaserHum() {
    if (this.muted || this.disposed || this.laserGain) return;
    this.laserWanted = true;
    scheduleWithAudioContext(
      this.ensureContext(),
      (ctx) => {
        if (!this.laserWanted || this.laserGain) return;
        const now = ctx.currentTime;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.12, now + 0.25);

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(420, now);
        filter.frequency.linearRampToValueAtTime(780, now + 2.5);
        filter.Q.value = 3.2;

        const oscA = ctx.createOscillator();
        oscA.type = 'sawtooth';
        oscA.frequency.setValueAtTime(92, now);
        oscA.frequency.linearRampToValueAtTime(118, now + 2.8);

        const oscB = ctx.createOscillator();
        oscB.type = 'triangle';
        oscB.frequency.setValueAtTime(276, now);
        oscB.frequency.linearRampToValueAtTime(354, now + 2.8);

        oscA.connect(filter);
        oscB.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);

        oscA.start(now);
        oscB.start(now);

        this.laserGain = gain;
        this.laserOscA = oscA;
        this.laserOscB = oscB;
      },
      () => this.muted || this.disposed || !this.laserWanted,
    );
  }

  stopLaserHum() {
    this.laserWanted = false;
    if (!this.laserGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      this.laserGain.gain.cancelScheduledValues(now);
      this.laserGain.gain.setValueAtTime(Math.max(0.0001, this.laserGain.gain.value), now);
      this.laserGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      this.laserOscA?.stop(now + 0.16);
      this.laserOscB?.stop(now + 0.16);
    } catch {
      /* already stopped */
    }
    this.laserGain = null;
    this.laserOscA = null;
    this.laserOscB = null;
  }

  playQuantaniumDetonation() {
    this.run((ctx) => {
      const now = ctx.currentTime;

      // 1. Deep sub-bass shockwave boom
      const subOsc = ctx.createOscillator();
      const subGain = ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(125, now);
      subOsc.frequency.exponentialRampToValueAtTime(22, now + 0.85);
      subGain.gain.setValueAtTime(0.4, now);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
      subOsc.connect(subGain);
      subGain.connect(ctx.destination);
      subOsc.start(now);
      subOsc.stop(now + 1.1);

      // 2. Fiery filtered blast roar
      if (this.noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2400, now);
        lp.frequency.exponentialRampToValueAtTime(160, now + 1.25);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.34, now);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);
        noise.connect(lp);
        lp.connect(nGain);
        nGain.connect(ctx.destination);
        noise.start(now);
        noise.stop(now + 1.4);
      }

      // 3. Crystalline Quantanium overcharge crackle
      const ping = ctx.createOscillator();
      const pingGain = ctx.createGain();
      ping.type = 'triangle';
      ping.frequency.setValueAtTime(1480, now);
      ping.frequency.exponentialRampToValueAtTime(280, now + 0.32);
      pingGain.gain.setValueAtTime(0.14, now);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
      ping.connect(pingGain);
      pingGain.connect(ctx.destination);
      ping.start(now);
      ping.stop(now + 0.36);
    });
  }

  playGoldDiscovery() {
    this.run((ctx) => {
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];

      notes.forEach((freq, idx) => {
        const start = now + idx * 0.065;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx < 3 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.15, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.72);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.76);
      });
    });
  }

  playEmptyFracture() {
    this.run((ctx) => {
      if (!this.noiseBuffer) return;
      const now = ctx.currentTime;

      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(320, now);
      bp.Q.value = 1.6;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
      noise.connect(bp);
      bp.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.42);
    });
  }

  dispose() {
    this.disposed = true;
    this.detachUnlock?.();
    this.detachUnlock = null;
    this.stopLaserHum();
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        /* ignore close error */
      });
      this.ctx = null;
    }
    this.noiseBuffer = null;
  }
}
