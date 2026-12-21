import { describe, expect, it } from 'vitest';
import {
  RACE_CLOSED_TRACK_IDS,
  RACE_OPEN_TRACK_IDS,
  RACE_TRACK_IDS,
  isClosedRaceTrack,
} from './race-model';
import { RACE_CIRCUIT_GROUPS, buildRaceTrackBlueprint } from './race-track-blueprint';

describe('SQP-040 race-track-blueprint 2D SVG projection', () => {
  it('projects all 50 canonical tracks (25 open + 25 closed) deterministically within bounds', () => {
    expect(RACE_CIRCUIT_GROUPS.open).toEqual(RACE_OPEN_TRACK_IDS);
    expect(RACE_CIRCUIT_GROUPS.closed).toEqual(RACE_CLOSED_TRACK_IDS);
    expect(RACE_CIRCUIT_GROUPS.all).toHaveLength(10);

    let count = 0;
    for (const system of RACE_TRACK_IDS) {
      const closed = isClosedRaceTrack(system);
      for (let variant = 0; variant < 5; variant++) {
        const bp = buildRaceTrackBlueprint(system, variant, {
          width: 320,
          height: 160,
          padding: 16,
        });
        count += 1;

        expect(bp.system).toBe(system);
        expect(bp.closed).toBe(closed);
        expect(bp.variant).toBe(variant);
        expect(bp.lengthKm).toBeGreaterThan(0);
        expect(bp.pathD.startsWith('M ')).toBe(true);
        expect(bp.pathD.endsWith(' Z')).toBe(closed);
        expect(bp.pathD).not.toContain('NaN');
        expect(bp.pathD).not.toContain('Infinity');

        expect(bp.startPoint.x).toBeGreaterThanOrEqual(15);
        expect(bp.startPoint.x).toBeLessThanOrEqual(305);
        expect(bp.startPoint.y).toBeGreaterThanOrEqual(15);
        expect(bp.startPoint.y).toBeLessThanOrEqual(145);

        if (closed) {
          expect(bp.finishPoint).toEqual(bp.startPoint);
        } else {
          expect(bp.finishPoint).not.toEqual(bp.startPoint);
        }

        expect(bp.narrowSegments.length).toBe(bp.counts.narrowZones);
        expect(bp.wormPoints.length).toBe(bp.counts.worms);
        expect(bp.nebulaPoints.length).toBe(bp.counts.nebulae);
        expect(bp.boostPoints.length).toBe(bp.counts.boosts);

        // Deterministic output on repeated calls
        const repeat = buildRaceTrackBlueprint(system, variant, {
          width: 320,
          height: 160,
          padding: 16,
        });
        expect(repeat.pathD).toBe(bp.pathD);
        expect(repeat.geometryRev).toBe(bp.geometryRev);
      }
    }
    expect(count).toBe(50);
  });
});
