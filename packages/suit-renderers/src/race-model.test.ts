import { describe, expect, it } from 'vitest';
import {
  RACE_DEMO_CYCLE_MS,
  computeRaceCamera,
  createRaceDemoSnapshot,
  getTrackMetrics,
  interpolatePilotProgress,
  projectPilotToTrack,
  rankRacePilots,
  sanitizeRacePayload,
  type RaceOverlayPayload,
} from './race-model';

describe('SQP-015 Quantum Race view-model, camera & 2.5D projection', () => {
  it('sanitizes authoritative payloads and never exposes podium before finished', () => {
    const leakyRunning: RaceOverlayPayload = {
      phase: 'running',
      trackLength: 1000,
      elapsedMs: 4200,
      pilots: [
        {
          id: 'p1',
          displayName: 'Ace',
          shipId: 'Cometa',
          lane: 0,
          progress: 1.4,
          speed: 300,
          turboActive: true,
          turbosLeft: 7,
          finishedRank: 1,
        },
        {
          id: 'p2',
          displayName: 'Ghost',
          shipId: 'unknown-ship',
          lane: 1,
          progress: -0.2,
          speed: -50,
          turboActive: false,
          turbosLeft: -1,
        },
      ],
      podium: [{ rank: 1, pilotId: 'p1', displayName: 'Ace', shipId: 'cometa', prizeQc: 1000 }],
    };

    const sanitized = sanitizeRacePayload(leakyRunning);
    expect(sanitized.podium).toEqual([]);
    expect(sanitized.pilots[0]?.shipId).toBe('comet');
    expect(sanitized.pilots[0]?.progress).toBe(1);
    expect(sanitized.pilots[0]?.turbosLeft).toBe(3);
    expect(sanitized.pilots[1]?.shipId).toBe('falcon');
    expect(sanitized.pilots[1]?.progress).toBe(0);
    expect(sanitized.pilots[1]?.speed).toBe(0);
    expect(sanitized.pilots[1]?.turbosLeft).toBe(0);

    const finished = sanitizeRacePayload({ ...leakyRunning, phase: 'finished' });
    expect(finished.podium).toHaveLength(1);
    expect(finished.podium[0]?.displayName).toBe('Ace');
  });

  it('orders pilots strictly by authoritative finishedRank first, then progress and lane', () => {
    const sanitized = sanitizeRacePayload({
      phase: 'running',
      trackLength: 1000,
      elapsedMs: 12_000,
      pilots: [
        {
          id: 'a',
          displayName: 'RunnerUp',
          shipId: 'halcon',
          lane: 2,
          progress: 1,
          speed: 0,
          turboActive: false,
          turbosLeft: 0,
          finishedRank: 2,
        },
        {
          id: 'b',
          displayName: 'Winner',
          shipId: 'espectro',
          lane: 5,
          progress: 1,
          speed: 0,
          turboActive: false,
          turbosLeft: 1,
          finishedRank: 1,
        },
        {
          id: 'c',
          displayName: 'Chaser',
          shipId: 'lanza',
          lane: 0,
          progress: 0.72,
          speed: 220,
          turboActive: false,
          turbosLeft: 2,
        },
      ],
    });

    const ranked = rankRacePilots(sanitized.pilots);
    expect(ranked.map((p) => p.id)).toEqual(['b', 'a', 'c']);
  });

  it('clamps leader-tracking camera smoothly within world track bounds', () => {
    const metrics = getTrackMetrics(1000, 1280);
    const pilots = sanitizeRacePayload({
      phase: 'running',
      trackLength: 1000,
      elapsedMs: 5000,
      pilots: [
        {
          id: 'lead',
          displayName: 'Lead',
          shipId: 'cometa',
          lane: 0,
          progress: 0.95,
          speed: 400,
          turboActive: true,
          turbosLeft: 1,
        },
      ],
    }).pilots;

    const instant = computeRaceCamera({
      pilots,
      trackLength: 1000,
      viewportWidth: 1280,
      prevCameraX: 0,
      dtSec: 0.016,
      reducedMotion: true,
    });
    expect(instant).toBeGreaterThan(0);
    expect(instant).toBeLessThanOrEqual(metrics.maxCameraX);

    const smooth = computeRaceCamera({
      pilots,
      trackLength: 1000,
      viewportWidth: 1280,
      prevCameraX: 0,
      dtSec: 0.016,
      reducedMotion: false,
    });
    expect(smooth).toBeGreaterThan(0);
    expect(smooth).toBeLessThan(instant);
  });

  it('projects foreground lanes larger for 2.5D depth and disables hover bob in reducedMotion', () => {
    const backLane = projectPilotToTrack({
      progress: 0.5,
      lane: 0,
      laneCount: 10,
      trackLength: 1000,
      viewportWidth: 1280,
      viewportHeight: 720,
      cameraX: 800,
      elapsedSec: 1.5,
      turboActive: false,
      reducedMotion: true,
    });
    const frontLane = projectPilotToTrack({
      progress: 0.5,
      lane: 9,
      laneCount: 10,
      trackLength: 1000,
      viewportWidth: 1280,
      viewportHeight: 720,
      cameraX: 800,
      elapsedSec: 1.5,
      turboActive: false,
      reducedMotion: true,
    });

    expect(frontLane.scale).toBeGreaterThan(backLane.scale);
    expect(frontLane.screenY).toBeGreaterThan(backLane.screenY);
    expect(frontLane.zIndex).toBeGreaterThan(backLane.zIndex);

    expect(interpolatePilotProgress(0.2, 0.5, 0.016, true)).toBe(0.5);
    expect(interpolatePilotProgress(0.2, 0.25, 0.016, false)).toBeGreaterThan(0.2);
  });

  it('produces identical deterministic 10-ship demo snapshots across runs and cycles', () => {
    const countdown = createRaceDemoSnapshot(1200, 777);
    expect(countdown.phase).toBe('countdown');
    expect(countdown.pilots).toHaveLength(10);
    expect(countdown.podium).toEqual([]);

    const midA = createRaceDemoSnapshot(10_500, 777);
    const midB = createRaceDemoSnapshot(10_500 + RACE_DEMO_CYCLE_MS, 777);
    expect(midA).toEqual(midB);
    expect(midA.phase).toBe('running');
    expect(midA.podium).toEqual([]);

    const end = createRaceDemoSnapshot(24_000, 777);
    expect(end.phase).toBe('finished');
    expect(end.podium).toHaveLength(3);
    expect(end.podium.map((p) => p.rank)).toEqual([1, 2, 3]);
  });
});
