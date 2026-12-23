import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  scheduleWithAudioContext,
  type AudioStateLike,
  type ResumableAudioContext,
} from '../../apps/suit-overlay/src/audio/audioSchedule';

const ROOT = resolve(process.cwd());

describe('SQP-067 universal Web Audio unlock & safe async scheduling', () => {
  it('runs immediately when AudioContext is already running', () => {
    const ctx: ResumableAudioContext = {
      state: 'running',
      resume: vi.fn(async () => {}),
    };
    const onReady = vi.fn();

    scheduleWithAudioContext(ctx, onReady);

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledWith(ctx);
    expect(ctx.resume).not.toHaveBeenCalled();
  });

  it('resumes a suspended AudioContext before invoking onReady so sounds are never dropped', async () => {
    let state: AudioStateLike = 'suspended';
    let resolveResume!: () => void;
    const ctx: ResumableAudioContext = {
      get state() {
        return state;
      },
      resume: vi.fn(
        () =>
          new Promise<void>((res) => {
            resolveResume = () => {
              state = 'running';
              res();
            };
          }),
      ),
    };
    const onReady = vi.fn();

    scheduleWithAudioContext(ctx, onReady);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();

    resolveResume();
    await Promise.resolve();
    await Promise.resolve();

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledWith(ctx);
  });

  it('respects shouldCancel when muted or disposed while resume() is pending', async () => {
    let state: AudioStateLike = 'suspended';
    let cancelled = false;
    let resolveResume!: () => void;
    const ctx: ResumableAudioContext = {
      get state() {
        return state;
      },
      resume: vi.fn(
        () =>
          new Promise<void>((res) => {
            resolveResume = () => {
              state = 'running';
              res();
            };
          }),
      ),
    };
    const onReady = vi.fn();

    scheduleWithAudioContext(ctx, onReady, () => cancelled);
    cancelled = true;
    resolveResume();
    await Promise.resolve();
    await Promise.resolve();

    expect(onReady).not.toHaveBeenCalled();
  });

  it('ignores null or closed AudioContexts and rejected resume() promises safely', async () => {
    const onReady = vi.fn();
    scheduleWithAudioContext(null, onReady);
    scheduleWithAudioContext({ state: 'closed', resume: vi.fn(async () => {}) }, onReady);

    const blocked: ResumableAudioContext = {
      state: 'suspended',
      resume: vi.fn(async () => {
        throw new Error('NotAllowedError');
      }),
    };
    scheduleWithAudioContext(blocked, onReady);
    await Promise.resolve();
    await Promise.resolve();

    expect(onReady).not.toHaveBeenCalled();
  });

  it('ensures live desktop consoles no longer expose obsolete rehearsal toggles', () => {
    for (const rel of [
      'apps/suit-desktop/src/components/LiveGiveaway.tsx',
      'apps/suit-desktop/src/pages/QuizPage.tsx',
      'apps/suit-desktop/src/pages/MiningPage.tsx',
      'apps/suit-desktop/src/pages/DataHackPage.tsx',
    ]) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} should not render onDemo rehearsal switches`).not.toContain('onDemo');
      expect(src, `${rel} should not import GiveawayControlPanel`).not.toContain(
        'GiveawayControlPanel',
      );
    }
  });
});
