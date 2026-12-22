/**
 * SQP-039: one source for the 50 Race tracks. The generator in
 * `packages/suit-renderers` (what the overlay draws) must equal the files
 * Rust races on (`crates/suit-games/tracks`). To regenerate the files after
 * a deliberate track change: `UPDATE_RACE_TRACKS=1 pnpm vitest run
 * tests/unit/race-tracks-shared.test.ts`, then commit them.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCanonicalTrackJson } from '../../packages/suit-renderers/src/race-tracks-data';
import { RACE_TRACK_IDS, isClosedRaceTrack } from '../../packages/suit-renderers/src/race-model';

const DIR = resolve(import.meta.dirname, '..', '..', 'crates', 'suit-games', 'tracks');
const file = (system: string, variant: number) => resolve(DIR, `${system}-${variant}.json`);

describe('SQP-039 shared Race track files', () => {
  if (process.env.UPDATE_RACE_TRACKS === '1') {
    mkdirSync(DIR, { recursive: true });
    for (const system of RACE_TRACK_IDS) {
      for (let v = 0; v < 5; v++) {
        writeFileSync(
          file(system, v),
          `${JSON.stringify(buildCanonicalTrackJson(system, v), null, 2)}\n`,
        );
      }
    }
  }

  it('has a file for each of the 50 routes, equal to what the overlay draws', () => {
    expect(RACE_TRACK_IDS).toHaveLength(10);
    for (const system of RACE_TRACK_IDS) {
      for (let v = 0; v < 5; v++) {
        const path = file(system, v);
        expect(existsSync(path), path).toBe(true);
        const stored = JSON.parse(readFileSync(path, 'utf8'));
        const generated = buildCanonicalTrackJson(system, v);
        expect(stored, `${system}-${v}`).toEqual(JSON.parse(JSON.stringify(generated)));
        expect(stored.closed).toBe(isClosedRaceTrack(system));
        expect(stored.geometryRev).toMatch(
          stored.closed ? /^v10c-[0-9a-f]{16}$/ : /^v9-[0-9a-f]{16}$/,
        );
      }
    }
  });

  it('gives every route its own geometry revision', () => {
    const revs = new Set<string>();
    for (const system of RACE_TRACK_IDS) {
      for (let v = 0; v < 5; v++) revs.add(buildCanonicalTrackJson(system, v).geometryRev);
    }
    expect(revs.size).toBe(50);
  });
});
