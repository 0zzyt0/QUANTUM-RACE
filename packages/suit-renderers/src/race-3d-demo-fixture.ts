import {
  RACE_LIVE_PROTO,
  RACE_PILOT_FLAG,
  type RaceCameraMode,
  type RaceFrameTuple,
  type RaceGridEntry,
  type RaceLiveEvent,
  type RaceLiveFrame,
  type RaceLiveSnapshot,
  type RaceMusicTrackId,
} from './race-3d-contract';
import { clampRaceLaps, type RacePodiumEntry, type RaceTrackId } from './race-model';
import { buildCanonicalTrackJson } from './race-tracks-data';

export interface Race3DDemoPlayback {
  snapshot: RaceLiveSnapshot;
  prevFrame: RaceLiveFrame | null;
  nextFrame: RaceLiveFrame | null;
  events: readonly RaceLiveEvent[];
}

export const RACE_3D_DEMO_CYCLE_MS = 56_000;
const COUNTDOWN_MS = 6_000;
const RACE_ACTIVE_END_MS = 48_000;
const TICK_MS = 100; // 10 Hz live contract parity!

const DEMO_GRID: readonly RaceGridEntry[] = [
  { pilotId: 'p1', displayName: 'OzzyPilot', shipId: 'falcon', slot: 0, shielded: true },
  { pilotId: 'p2', displayName: 'ValkyrieSC', shipId: 'phoenix', slot: 1, shielded: true },
  { pilotId: 'p3', displayName: 'NovaDrift', shipId: 'lance', slot: 2, shielded: true },
  { pilotId: 'p4', displayName: 'Kael_Stanton', shipId: 'manta', slot: 3, shielded: false },
  { pilotId: 'p5', displayName: 'LyraQuantum', shipId: 'raven', slot: 4, shielded: true },
  { pilotId: 'p6', displayName: 'DracoPyro', shipId: 'hammer', slot: 5, shielded: false },
  { pilotId: 'p7', displayName: 'SoraOrbital', shipId: 'trident', slot: 6, shielded: true },
  { pilotId: 'p8', displayName: 'TarkusNyx', shipId: 'valkyrie', slot: 7, shielded: false },
  { pilotId: 'p9', displayName: 'VexComet', shipId: 'comet', slot: 8, shielded: true },
  { pilotId: 'p10', displayName: 'NeroDust', shipId: 'mule', slot: 9, shielded: false },
  { pilotId: 'p11', displayName: 'ZaraPhase', shipId: 'specter', slot: 10, shielded: true },
  { pilotId: 'p12', displayName: 'MakoDepth', shipId: 'shark', slot: 11, shielded: false },
] as const;

interface RecordedTrackFixture {
  closed: boolean;
  laps: number;
  lapLengthMm: number;
  trackLengthMm: number;
  geometryRev: string;
  frames: readonly RaceLiveFrame[];
  events: readonly RaceLiveEvent[];
  podium: readonly RacePodiumEntry[];
}

const fixtureCache = new Map<string, RecordedTrackFixture>();

/**
 * Generates and caches a pre-recorded 10 Hz `proto: 1` fixture of frames and discrete
 * events for `?demo=1` preview (strictly recorded playback data — the Three.js renderer
 * never runs race physics, per ADR-0024 §5).
 */
function getOrCreateRecordedFixture(
  system: RaceTrackId,
  variant: number,
  requestedLaps?: number,
): RecordedTrackFixture {
  const track = buildCanonicalTrackJson(system, variant);
  const laps = clampRaceLaps(requestedLaps, track.closed);
  const key = `${system}-${variant}-L${laps}`;
  const cached = fixtureCache.get(key);
  if (cached) return cached;

  const lapLen = track.lengthMm;
  const len = track.closed ? lapLen * laps : lapLen;
  const totalTicks = Math.floor((RACE_ACTIVE_END_MS - COUNTDOWN_MS) / TICK_MS);
  const frames: RaceLiveFrame[] = [];
  const events: RaceLiveEvent[] = [];

  // Staggered wide-grid start slots (4 cols × 3 rows across 37m widened launch deck!)
  const pilotS = DEMO_GRID.map((_, i) => {
    const row = Math.floor(i / 4);
    const col = i % 4;
    return Math.round((0.021 - row * 0.005 - (col % 2) * 0.0014) * lapLen);
  });
  const pilotLat = DEMO_GRID.map((_, i) => {
    const col = i % 4;
    return Math.round((col / 3 - 0.5) * 26_000);
  });
  const pilotShield = DEMO_GRID.map((g) => g.shielded);
  const finishRanks = new Map<number, number>();
  let nextRank = 1;
  let blackHoleS = Math.round(0.36 * lapLen);

  const narrowHalfWidthAt = (t: number): number => {
    if ((t > 0.395 && t < 0.475) || (t > 0.765 && t < 0.845)) return 1900;
    if (t < 0.065 || t > 0.94) return 15_000;
    return 7_800;
  };

  // Pace closed multi-lap demo so all `laps` laps complete cleanly within the 40 s active window
  const targetDurationSec = (RACE_ACTIVE_END_MS - COUNTDOWN_MS) / 1000;
  const paceSpeedMmS = track.closed ? (len * 1.05) / targetDurationSec : 54_500;

  for (let tick = 0; tick <= totalTicks; tick++) {
    const simMs = tick * TICK_MS;
    const sec = simMs / 1000;

    // 3-second Black Hole teleport schedule (coordinates along lap centerline)
    if (tick > 0 && tick % 30 === 0) {
      const stops = [0.36, 0.52, 0.64, 0.74, 0.88, 0.17];
      blackHoleS = Math.round((stops[(tick / 30) % stops.length] ?? 0.48) * lapLen);
      events.push({
        kind: 'blackHole',
        tick,
        sMm: blackHoleS,
        fromTick: tick,
        untilTick: tick + 30,
        cue: `bh:${tick}`,
      });
    }

    // Scripted iconic showcase moments in the recorded demo fixture
    if (tick === 45) {
      events.push({ kind: 'turbo', tick, slot: 0, usesLeft: 2, cue: `turbo:0:${tick}` });
    }
    if (tick === 115) {
      // Space Worm double-latch demo (slots 3 & 5)
      events.push({
        kind: 'worm',
        tick,
        crater: 0,
        slots: [3, 5],
        untilTick: tick + 20,
        cue: `worm:0:${tick}`,
      });
    }
    if (tick === 145) {
      // Owner rule demo: Shield blocks Space Worm cleanly!
      pilotShield[1] = false;
      events.push({ kind: 'shield', tick, slot: 1, blocked: 'worm', cue: `shield:1:${tick}` });
    }
    if (tick === 190) {
      // Narrow Choke #1 bump collision!
      events.push({ kind: 'collision', tick, a: 0, b: 2, intensity: 3, cue: `col:0:2:${tick}` });
    }
    if (tick === 240) {
      // Guided missile fired from slot 4 -> slot 1
      events.push({
        kind: 'missile',
        tick,
        fromSlot: 4,
        targetSlot: 1,
        hitTick: tick + 12,
        cue: `mis:4:${tick}`,
      });
    }
    if (tick === 252) {
      // Unshielded impact -> explosion + exponential respawn ramp
      events.push({
        kind: 'explosion',
        tick,
        slot: 1,
        cause: 'missile',
        respawnTick: tick + 10,
        cue: `exp:1:${tick}`,
      });
    }
    if (tick === 300) {
      // Phase Jump power-up warps slot 8 into 4th place
      events.push({
        kind: 'phaseJump',
        tick,
        slot: 8,
        fromRank: 9,
        toRank: 4,
        displacedSlot: 3,
        cue: `phase:8:${tick}`,
      });
    }

    const tuples: RaceFrameTuple[] = [];
    for (let i = 0; i < DEMO_GRID.length; i++) {
      const curS = pilotS[i] ?? 0;
      const lapS = track.closed ? curS % lapLen : curS;
      const t = lapS / lapLen;
      const inWorm = (i === 3 || i === 5) && tick >= 115 && tick < 135;
      const inRespawn = i === 1 && tick >= 252 && tick < 262;
      const inTurbo =
        (i === 0 && tick >= 45 && tick < 60) || (i === 2 && tick >= 210 && tick < 225);
      const inNebula = track.nebulaeT.some((nt) => Math.abs(t - nt) < 0.015);
      const inBh = Math.abs(lapS - blackHoleS) < 26_000;

      const baseSpeedMmS =
        paceSpeedMmS +
        ((i * 7) % 5) * (paceSpeedMmS * 0.021) +
        Math.sin(sec * 0.7 + i * 1.1) * (paceSpeedMmS * 0.07);
      const slowMul =
        (inRespawn ? 0 : 1) *
        (inWorm ? 0.38 : 1) *
        (inNebula ? 0.54 : 1) *
        (inBh ? 0.46 : 1) *
        (inTurbo ? 1.38 : 1);
      const speedMmS = finishRanks.has(i) ? 0 : Math.round(baseSpeedMmS * slowMul);

      if (tick > 0 && !finishRanks.has(i)) {
        const nextS = Math.min(len, curS + Math.round((speedMmS * TICK_MS) / 1000));
        pilotS[i] = nextS;
        const nextLapT = track.closed ? (nextS % lapLen) / lapLen : nextS / lapLen;
        const maxLat = narrowHalfWidthAt(nextLapT);
        const targetLat = Math.sin(sec * 0.65 + i * 1.45) * Math.min(6_500, maxLat * 0.85);
        pilotLat[i] = Math.round(
          Math.max(
            -maxLat,
            Math.min(maxLat, (pilotLat[i] ?? 0) + (targetLat - (pilotLat[i] ?? 0)) * 0.28),
          ),
        );
        const finishThreshold = track.closed ? len : Math.round(len * 0.982);
        if (nextS >= finishThreshold) {
          const rank = nextRank++;
          finishRanks.set(i, rank);
          events.push({ kind: 'finish', tick, slot: i, rank, simMs, cue: `fin:${i}` });
        }
      }

      let flags = 0;
      if (inTurbo) flags |= RACE_PILOT_FLAG.TURBO;
      if (pilotShield[i]) flags |= RACE_PILOT_FLAG.SHIELD;
      if (inWorm) flags |= RACE_PILOT_FLAG.WORM_LATCHED;
      if (inRespawn) flags |= RACE_PILOT_FLAG.RESPAWNING;
      if (inNebula) flags |= RACE_PILOT_FLAG.IN_NEBULA;
      if (inBh) flags |= RACE_PILOT_FLAG.IN_BLACK_HOLE;
      if (finishRanks.has(i)) flags |= RACE_PILOT_FLAG.FINISHED;

      tuples.push([i, pilotS[i] ?? 0, pilotLat[i] ?? 0, speedMmS, flags]);
    }

    frames.push({ tick, simMs, p: tuples, blackHoleSMm: blackHoleS });
  }

  // Ensure top-3 podium entries come strictly from recorded finish events (or standings at tape end)
  const sortedSlots = [...DEMO_GRID.keys()].sort((a, b) => {
    const ra = finishRanks.get(a);
    const rb = finishRanks.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return (pilotS[b] ?? 0) - (pilotS[a] ?? 0);
  });

  const payouts: readonly [number, number, number] = [550, 300, 150];
  const podium: RacePodiumEntry[] = ([0, 1, 2] as const).map((idx) => {
    const slot = sortedSlots[idx] ?? idx;
    const g = DEMO_GRID[slot] ?? DEMO_GRID[0]!;
    return {
      rank: (idx + 1) as 1 | 2 | 3,
      pilotId: g.pilotId,
      displayName: g.displayName,
      shipId: g.shipId,
      prizeKind: 'qc',
      prizeQc: payouts[idx],
    };
  });

  const recorded: RecordedTrackFixture = {
    closed: track.closed,
    laps,
    lapLengthMm: lapLen,
    trackLengthMm: len,
    geometryRev: track.geometryRev,
    frames,
    events,
    podium,
  };
  fixtureCache.set(key, recorded);
  return recorded;
}

/**
 * Samples the pre-recorded 10 Hz demo fixture at `elapsedMs` (loops smoothly every 56 s).
 */
export function sampleRace3DDemoPlayback(
  elapsedMs: number,
  system: RaceTrackId = 'stanton',
  variant = 0,
  cameraMode: RaceCameraMode = 'auto_tv',
  laps?: number,
  musicTrack: RaceMusicTrackId = 'auto',
): Race3DDemoPlayback {
  const fixture = getOrCreateRecordedFixture(system, variant, laps);
  const loopMs =
    ((elapsedMs % RACE_3D_DEMO_CYCLE_MS) + RACE_3D_DEMO_CYCLE_MS) % RACE_3D_DEMO_CYCLE_MS;

  if (loopMs < COUNTDOWN_MS) {
    const first = fixture.frames[0] ?? null;
    return {
      snapshot: {
        proto: RACE_LIVE_PROTO,
        raceId: `demo-${system}-v${variant}-L${fixture.laps}`,
        phase: 'countdown',
        track: {
          system,
          variant,
          size: 'large',
          lengthMm: fixture.trackLengthMm,
          geometryRev: fixture.geometryRev,
          closed: fixture.closed,
          laps: fixture.laps,
          lapLengthMm: fixture.lapLengthMm,
        },
        grid: DEMO_GRID,
        tick: 0,
        simMs: 0,
        countdownEndsAt: Date.now() + (COUNTDOWN_MS - loopMs),
        lastFrame: first,
        cameraMode,
        musicTrack,
        cosmeticSeed: 20261218,
        prizeLabel: '1,000 QC (55/30/15)',
        prizeKind: 'qc',
      },
      prevFrame: first,
      nextFrame: first,
      events: [],
    };
  }

  const simMs = Math.min(RACE_ACTIVE_END_MS - COUNTDOWN_MS, loopMs - COUNTDOWN_MS);
  const idxNext = Math.min(fixture.frames.length - 1, Math.ceil(simMs / TICK_MS));
  const idxPrev = Math.max(0, idxNext - 1);
  const prevFrame = fixture.frames[idxPrev] ?? null;
  const nextFrame = fixture.frames[idxNext] ?? prevFrame;
  const finished = loopMs >= RACE_ACTIVE_END_MS;
  const curTick = nextFrame?.tick ?? 0;

  return {
    snapshot: {
      proto: RACE_LIVE_PROTO,
      raceId: `demo-${system}-v${variant}-L${fixture.laps}`,
      phase: finished ? 'finished' : 'running',
      track: {
        system,
        variant,
        size: 'large',
        lengthMm: fixture.trackLengthMm,
        geometryRev: fixture.geometryRev,
        closed: fixture.closed,
        laps: fixture.laps,
        lapLengthMm: fixture.lapLengthMm,
      },
      grid: DEMO_GRID,
      tick: curTick,
      simMs,
      countdownEndsAt: null,
      lastFrame: nextFrame,
      cameraMode,
      musicTrack,
      cosmeticSeed: 20261218,
      prizeLabel: '1,000 QC (55/30/15)',
      prizeKind: 'qc',
      podium: finished ? fixture.podium : undefined,
    },
    prevFrame,
    nextFrame,
    events: fixture.events.filter((ev) => ev.tick <= curTick),
  };
}
