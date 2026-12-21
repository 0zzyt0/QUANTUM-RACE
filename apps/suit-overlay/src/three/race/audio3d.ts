import { createDeterministicRng, type RaceTrackId } from '@quantum-race/suit-renderers';

function midiHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

type NoteToken = number | readonly [number, number?, string?];

interface ChordBar {
  bass: number;
  notes: readonly [number, number, number, number];
}

interface HyperTrackDef {
  title: string;
  bpm: number;
  leadWave: OscillatorType;
  subLeadWave: OscillatorType;
  harmonyWave: OscillatorType;
  bassPattern: readonly number[];
  arpOrder: readonly number[];
  chords: readonly ChordBar[];
  leadA: readonly NoteToken[];
  leadB: readonly NoteToken[];
  harmonyB: readonly NoteToken[];
  leadE: readonly NoteToken[];
}

/**
 * 5 Original Elaborate Multi-Section Hyper-Chiptune Anthems (16 bars = 256 16th steps each):
 * INTRO -> DROP A -> CHORUS B (dual harmony) -> BREAKDOWN -> BUILD-UP (32nd snare roll) -> CLIMAX.
 * 100% Web Audio API — zero external files, zero CDNs, DMCA-free.
 */
const HYPER_TRACKS: Record<RaceTrackId, HyperTrackDef> = {
  stanton: {
    title: 'Stanton Hyperdrive',
    bpm: 158,
    leadWave: 'square',
    subLeadWave: 'sawtooth',
    harmonyWave: 'square',
    bassPattern: [1, 0, 2, 1, 0, 1, 2, 1, 1, 0, 2, 1, 0, 2, 1, 2],
    arpOrder: [0, 1, 2, 3, 2, 1, 3, 2, 0, 2, 3, 1, 2, 3, 2, 1],
    chords: [
      { bass: 42, notes: [54, 57, 61, 64] },
      { bass: 40, notes: [52, 56, 59, 64] },
      { bass: 42, notes: [54, 57, 61, 64] },
      { bass: 38, notes: [50, 54, 57, 61] },
      { bass: 45, notes: [57, 61, 64, 69] },
      { bass: 40, notes: [52, 56, 59, 64] },
      { bass: 38, notes: [50, 54, 57, 61] },
      { bass: 40, notes: [52, 56, 59, 64] },
      { bass: 49, notes: [49, 52, 56, 59] },
      { bass: 42, notes: [54, 57, 61, 64] },
      { bass: 47, notes: [47, 50, 54, 57] },
      { bass: 49, notes: [49, 52, 56, 59] },
      { bass: 38, notes: [50, 54, 57, 61] },
      { bass: 40, notes: [52, 56, 59, 64] },
      { bass: 38, notes: [50, 54, 57, 61] },
      { bass: 40, notes: [52, 56, 59, 64] },
    ],
    leadA: [
      [78, 2, 'f'],
      0,
      78,
      81,
      [85, 3, 'v'],
      0,
      0,
      83,
      81,
      0,
      78,
      76,
      [78, 3, 'g'],
      0,
      0,
      0,
      [74, 2, 'f'],
      0,
      74,
      78,
      [81, 3, 'v'],
      0,
      0,
      85,
      [86, 2, 'g'],
      0,
      85,
      81,
      [78, 3, 'v'],
      0,
      0,
      0,
      [81, 2, 'f'],
      0,
      81,
      85,
      [88, 3, 'v'],
      0,
      0,
      85,
      88,
      0,
      [90, 2, 'g'],
      88,
      85,
      81,
      83,
      0,
      [83, 3, 'v'],
      0,
      0,
      80,
      [83, 2, 'f'],
      0,
      85,
      83,
      80,
      76,
      78,
      80,
      [83, 3, 'g'],
      0,
      85,
      0,
    ],
    leadB: [
      [86, 3, 'f'],
      0,
      0,
      85,
      [86, 2, 'g'],
      0,
      88,
      86,
      [85, 2, 'v'],
      0,
      81,
      85,
      [86, 3, 'v'],
      0,
      0,
      0,
      [88, 3, 'f'],
      0,
      0,
      85,
      [88, 2, 'g'],
      0,
      90,
      88,
      [83, 3, 'v'],
      0,
      0,
      80,
      83,
      85,
      88,
      0,
      [85, 3, 'f'],
      0,
      0,
      83,
      [85, 2, 'g'],
      0,
      88,
      85,
      83,
      0,
      80,
      83,
      [85, 3, 'v'],
      0,
      0,
      0,
      [90, 3, 'f'],
      0,
      0,
      88,
      [85, 2, 'g'],
      0,
      81,
      85,
      88,
      85,
      83,
      81,
      [78, 3, 'v'],
      0,
      81,
      85,
    ],
    harmonyB: [
      [81, 3],
      0,
      0,
      78,
      81,
      0,
      83,
      81,
      78,
      0,
      74,
      78,
      [81, 3],
      0,
      0,
      0,
      [83, 3],
      0,
      0,
      80,
      83,
      0,
      85,
      83,
      [80, 3],
      0,
      0,
      76,
      80,
      83,
      83,
      0,
      [80, 3],
      0,
      0,
      78,
      80,
      0,
      83,
      80,
      78,
      0,
      76,
      78,
      [80, 3],
      0,
      0,
      0,
      [85, 3],
      0,
      0,
      83,
      81,
      0,
      78,
      81,
      83,
      81,
      78,
      76,
      [73, 3],
      0,
      76,
      81,
    ],
    leadE: [
      [90, 2, 'f'],
      0,
      88,
      86,
      [85, 2, 'g'],
      86,
      88,
      90,
      [93, 3, 'v'],
      0,
      0,
      90,
      88,
      86,
      85,
      81,
      [88, 2, 'f'],
      85,
      83,
      80,
      [83, 2, 'g'],
      85,
      88,
      90,
      [92, 3, 'v'],
      0,
      0,
      90,
      88,
      85,
      83,
      80,
    ],
  },
  pyro: {
    title: 'Pyro Volcanic Overdrive',
    bpm: 164,
    leadWave: 'sawtooth',
    subLeadWave: 'square',
    harmonyWave: 'sawtooth',
    bassPattern: [1, 1, 2, 1, 1, 2, 1, 2, 1, 1, 2, 1, 2, 1, 2, 1],
    arpOrder: [0, 3, 2, 1, 0, 2, 3, 1, 3, 2, 1, 0, 2, 3, 1, 2],
    chords: [
      { bass: 40, notes: [52, 55, 59, 64] },
      { bass: 41, notes: [53, 57, 60, 65] },
      { bass: 40, notes: [52, 55, 59, 64] },
      { bass: 41, notes: [53, 57, 60, 65] },
      { bass: 43, notes: [55, 59, 62, 67] },
      { bass: 41, notes: [53, 57, 60, 65] },
      { bass: 48, notes: [48, 52, 55, 60] },
      { bass: 50, notes: [50, 54, 57, 62] },
      { bass: 40, notes: [52, 55, 59, 64] },
      { bass: 47, notes: [47, 51, 54, 57] },
      { bass: 48, notes: [48, 52, 55, 60] },
      { bass: 43, notes: [55, 59, 62, 67] },
      { bass: 41, notes: [53, 57, 60, 65] },
      { bass: 47, notes: [47, 51, 54, 57] },
      { bass: 40, notes: [52, 55, 59, 64] },
      { bass: 47, notes: [47, 51, 54, 57] },
    ],
    leadA: [
      [76, 2, 'f'],
      77,
      76,
      0,
      [79, 2, 'g'],
      0,
      77,
      76,
      74,
      0,
      76,
      77,
      [79, 3, 'v'],
      0,
      77,
      76,
      [77, 2, 'f'],
      79,
      77,
      0,
      [81, 2, 'g'],
      0,
      79,
      77,
      76,
      0,
      77,
      81,
      [84, 3, 'v'],
      0,
      81,
      79,
      [79, 2, 'f'],
      81,
      83,
      0,
      [86, 3, 'v'],
      0,
      0,
      84,
      83,
      0,
      81,
      79,
      [83, 3, 'g'],
      0,
      81,
      79,
      [77, 2, 'f'],
      0,
      81,
      79,
      77,
      76,
      77,
      79,
      [81, 2, 'g'],
      0,
      79,
      77,
      [76, 3, 'v'],
      0,
      74,
      71,
    ],
    leadB: [
      [84, 3, 'f'],
      0,
      0,
      83,
      [84, 2, 'g'],
      0,
      86,
      84,
      [83, 2, 'v'],
      0,
      79,
      83,
      [84, 3, 'v'],
      0,
      0,
      0,
      [86, 3, 'f'],
      0,
      0,
      84,
      [86, 2, 'g'],
      0,
      88,
      86,
      [83, 3, 'v'],
      0,
      0,
      81,
      83,
      86,
      88,
      0,
      [88, 3, 'f'],
      0,
      0,
      86,
      [88, 2, 'g'],
      0,
      91,
      88,
      86,
      0,
      83,
      86,
      [88, 3, 'v'],
      0,
      0,
      0,
      [87, 2, 'f'],
      0,
      83,
      87,
      [90, 2, 'g'],
      0,
      87,
      83,
      87,
      86,
      83,
      81,
      [79, 2, 'g'],
      81,
      83,
      87,
    ],
    harmonyB: [
      [79, 3],
      0,
      0,
      76,
      79,
      0,
      81,
      79,
      76,
      0,
      72,
      76,
      [79, 3],
      0,
      0,
      0,
      [81, 3],
      0,
      0,
      78,
      81,
      0,
      83,
      81,
      [78, 3],
      0,
      0,
      74,
      78,
      81,
      83,
      0,
      [83, 3],
      0,
      0,
      79,
      83,
      0,
      86,
      83,
      79,
      0,
      76,
      79,
      [83, 3],
      0,
      0,
      0,
      [83, 2],
      0,
      78,
      83,
      87,
      0,
      83,
      78,
      83,
      81,
      78,
      75,
      75,
      76,
      78,
      83,
    ],
    leadE: [
      [88, 2, 'f'],
      86,
      84,
      83,
      [84, 2, 'g'],
      86,
      88,
      91,
      [92, 2, 'v'],
      91,
      88,
      86,
      88,
      86,
      83,
      79,
      [87, 2, 'f'],
      83,
      78,
      83,
      [87, 2, 'g'],
      90,
      87,
      83,
      [91, 3, 'v'],
      0,
      0,
      90,
      87,
      83,
      79,
      78,
    ],
  },
  nyx: {
    title: 'Nyx Neon Velocity',
    bpm: 150,
    leadWave: 'square',
    subLeadWave: 'triangle',
    harmonyWave: 'square',
    bassPattern: [1, 0, 2, 1, 0, 2, 1, 0, 1, 0, 2, 1, 0, 2, 2, 1],
    arpOrder: [0, 1, 2, 3, 1, 2, 3, 2, 0, 1, 3, 2, 1, 3, 2, 0],
    chords: [
      { bass: 36, notes: [48, 51, 55, 58] },
      { bass: 46, notes: [46, 50, 53, 58] },
      { bass: 36, notes: [48, 51, 55, 58] },
      { bass: 44, notes: [44, 48, 51, 55] },
      { bass: 39, notes: [51, 55, 58, 63] },
      { bass: 46, notes: [46, 50, 53, 58] },
      { bass: 41, notes: [53, 56, 60, 63] },
      { bass: 43, notes: [55, 58, 62, 65] },
      { bass: 44, notes: [44, 48, 51, 55] },
      { bass: 46, notes: [46, 50, 53, 58] },
      { bass: 44, notes: [44, 48, 51, 55] },
      { bass: 39, notes: [51, 55, 58, 63] },
      { bass: 41, notes: [53, 56, 60, 63] },
      { bass: 43, notes: [55, 59, 62, 65] },
      { bass: 44, notes: [44, 48, 51, 55] },
      { bass: 46, notes: [46, 50, 53, 58] },
    ],
    leadA: [
      [72, 2, 'f'],
      0,
      75,
      0,
      [79, 3, 'v'],
      0,
      0,
      77,
      75,
      0,
      74,
      75,
      [72, 3, 'g'],
      0,
      67,
      0,
      [75, 2, 'f'],
      0,
      79,
      0,
      [80, 3, 'v'],
      0,
      0,
      79,
      75,
      0,
      72,
      75,
      [79, 3, 'v'],
      0,
      0,
      0,
      [79, 2, 'f'],
      0,
      82,
      0,
      [87, 3, 'v'],
      0,
      0,
      86,
      84,
      0,
      82,
      79,
      [82, 3, 'g'],
      0,
      79,
      0,
      [82, 3, 'v'],
      0,
      0,
      79,
      [77, 2, 'g'],
      0,
      75,
      74,
      75,
      0,
      77,
      79,
      [74, 3, 'v'],
      0,
      75,
      0,
    ],
    leadB: [
      [80, 3, 'f'],
      0,
      0,
      79,
      [80, 2, 'g'],
      0,
      84,
      80,
      [79, 2, 'v'],
      0,
      77,
      79,
      [80, 3, 'v'],
      0,
      0,
      0,
      [82, 3, 'f'],
      0,
      0,
      80,
      [82, 2, 'g'],
      0,
      86,
      82,
      [79, 3, 'v'],
      0,
      0,
      77,
      79,
      82,
      84,
      0,
      [84, 3, 'f'],
      0,
      0,
      82,
      [84, 2, 'g'],
      0,
      87,
      84,
      82,
      0,
      80,
      82,
      [84, 3, 'v'],
      0,
      0,
      0,
      [86, 3, 'f'],
      0,
      0,
      84,
      [82, 2, 'g'],
      0,
      79,
      82,
      84,
      82,
      79,
      77,
      [79, 3, 'v'],
      0,
      82,
      0,
    ],
    harmonyB: [
      [77, 3],
      0,
      0,
      75,
      77,
      0,
      80,
      77,
      75,
      0,
      72,
      75,
      [77, 3],
      0,
      0,
      0,
      [79, 3],
      0,
      0,
      77,
      79,
      0,
      82,
      79,
      [74, 3],
      0,
      0,
      74,
      75,
      77,
      79,
      0,
      [80, 3],
      0,
      0,
      79,
      80,
      0,
      84,
      80,
      79,
      0,
      75,
      79,
      [80, 3],
      0,
      0,
      0,
      [82, 3],
      0,
      0,
      80,
      79,
      0,
      74,
      77,
      79,
      77,
      74,
      72,
      [74, 3],
      0,
      77,
      0,
    ],
    leadE: [
      [87, 2, 'f'],
      0,
      86,
      84,
      [82, 2, 'g'],
      84,
      86,
      87,
      [91, 3, 'v'],
      0,
      0,
      87,
      86,
      84,
      82,
      80,
      [86, 2, 'f'],
      84,
      82,
      79,
      [82, 2, 'g'],
      84,
      86,
      89,
      [89, 3, 'v'],
      0,
      0,
      86,
      84,
      82,
      79,
      77,
    ],
  },
  terra: {
    title: 'Terra Grand Prix',
    bpm: 160,
    leadWave: 'square',
    subLeadWave: 'sawtooth',
    harmonyWave: 'square',
    bassPattern: [1, 0, 2, 1, 0, 1, 2, 1, 1, 0, 2, 1, 0, 2, 1, 2],
    arpOrder: [0, 1, 2, 3, 2, 3, 1, 2, 0, 2, 3, 2, 1, 2, 3, 1],
    chords: [
      { bass: 43, notes: [55, 59, 62, 67] },
      { bass: 50, notes: [50, 54, 57, 62] },
      { bass: 43, notes: [55, 59, 62, 67] },
      { bass: 50, notes: [50, 54, 57, 62] },
      { bass: 40, notes: [52, 55, 59, 62] },
      { bass: 48, notes: [48, 52, 55, 59] },
      { bass: 48, notes: [48, 52, 55, 59] },
      { bass: 50, notes: [50, 54, 57, 62] },
      { bass: 47, notes: [47, 50, 54, 57] },
      { bass: 40, notes: [52, 55, 59, 62] },
      { bass: 45, notes: [45, 48, 52, 55] },
      { bass: 47, notes: [47, 50, 54, 57] },
      { bass: 48, notes: [48, 52, 55, 59] },
      { bass: 50, notes: [50, 54, 57, 62] },
      { bass: 48, notes: [48, 52, 55, 59] },
      { bass: 50, notes: [50, 54, 57, 62] },
    ],
    leadA: [
      [79, 2, 'f'],
      0,
      83,
      86,
      [83, 2, 'g'],
      0,
      81,
      79,
      76,
      0,
      79,
      81,
      [83, 3, 'v'],
      0,
      0,
      0,
      [81, 2, 'f'],
      0,
      86,
      88,
      [86, 3, 'v'],
      0,
      0,
      83,
      81,
      0,
      79,
      78,
      [81, 3, 'g'],
      0,
      0,
      0,
      [83, 2, 'f'],
      0,
      83,
      86,
      [88, 3, 'v'],
      0,
      0,
      86,
      83,
      0,
      81,
      79,
      [83, 3, 'v'],
      0,
      86,
      0,
      [84, 2, 'f'],
      0,
      83,
      81,
      [79, 2, 'g'],
      0,
      81,
      83,
      86,
      0,
      88,
      86,
      [83, 3, 'v'],
      0,
      81,
      0,
    ],
    leadB: [
      [88, 3, 'f'],
      0,
      0,
      86,
      [88, 2, 'g'],
      0,
      91,
      88,
      [86, 2, 'v'],
      0,
      83,
      86,
      [88, 3, 'v'],
      0,
      0,
      0,
      [90, 3, 'f'],
      0,
      0,
      88,
      [86, 2, 'g'],
      0,
      88,
      90,
      [86, 3, 'v'],
      0,
      0,
      81,
      83,
      86,
      88,
      0,
      [86, 3, 'f'],
      0,
      0,
      83,
      [86, 2, 'g'],
      0,
      90,
      86,
      83,
      0,
      81,
      83,
      [86, 3, 'v'],
      0,
      0,
      0,
      [91, 3, 'f'],
      0,
      0,
      88,
      [86, 2, 'g'],
      0,
      83,
      86,
      88,
      86,
      83,
      81,
      [79, 3, 'v'],
      0,
      83,
      86,
    ],
    harmonyB: [
      [84, 3],
      0,
      0,
      83,
      84,
      0,
      88,
      84,
      83,
      0,
      79,
      83,
      [84, 3],
      0,
      0,
      0,
      [86, 3],
      0,
      0,
      83,
      81,
      0,
      83,
      86,
      [81, 3],
      0,
      0,
      78,
      79,
      81,
      83,
      0,
      [83, 3],
      0,
      0,
      78,
      83,
      0,
      86,
      83,
      78,
      0,
      78,
      79,
      [83, 3],
      0,
      0,
      0,
      [88, 3],
      0,
      0,
      86,
      83,
      0,
      79,
      83,
      86,
      83,
      79,
      76,
      [76, 3],
      0,
      79,
      83,
    ],
    leadE: [
      [91, 2, 'f'],
      0,
      88,
      86,
      [84, 2, 'g'],
      86,
      88,
      91,
      [93, 3, 'v'],
      0,
      0,
      91,
      88,
      86,
      84,
      83,
      [90, 2, 'f'],
      86,
      83,
      81,
      [86, 2, 'g'],
      88,
      90,
      93,
      [95, 3, 'v'],
      0,
      0,
      93,
      90,
      88,
      86,
      83,
    ],
  },
  crusader: {
    title: 'Crusader Starlight Rush',
    bpm: 154,
    leadWave: 'square',
    subLeadWave: 'sawtooth',
    harmonyWave: 'square',
    bassPattern: [1, 0, 2, 1, 0, 1, 2, 1, 1, 0, 2, 1, 0, 2, 1, 2],
    arpOrder: [0, 2, 1, 3, 2, 1, 3, 2, 0, 1, 2, 3, 2, 3, 2, 1],
    chords: [
      { bass: 45, notes: [57, 60, 64, 67] },
      { bass: 43, notes: [55, 59, 62, 67] },
      { bass: 45, notes: [57, 60, 64, 67] },
      { bass: 41, notes: [53, 57, 60, 64] },
      { bass: 48, notes: [48, 52, 55, 60] },
      { bass: 43, notes: [55, 59, 62, 67] },
      { bass: 41, notes: [53, 57, 60, 64] },
      { bass: 43, notes: [55, 59, 62, 67] },
      { bass: 40, notes: [52, 55, 59, 62] },
      { bass: 45, notes: [57, 60, 64, 67] },
      { bass: 38, notes: [50, 53, 57, 60] },
      { bass: 40, notes: [52, 55, 59, 62] },
      { bass: 41, notes: [53, 57, 60, 64] },
      { bass: 40, notes: [52, 56, 59, 62] },
      { bass: 41, notes: [53, 57, 60, 64] },
      { bass: 43, notes: [55, 59, 62, 67] },
    ],
    leadA: [
      [81, 2, 'f'],
      0,
      79,
      81,
      [84, 3, 'v'],
      0,
      0,
      83,
      81,
      0,
      79,
      76,
      [81, 3, 'g'],
      0,
      0,
      0,
      [77, 2, 'f'],
      0,
      79,
      81,
      [84, 3, 'v'],
      0,
      0,
      86,
      [88, 2, 'g'],
      0,
      86,
      84,
      [81, 3, 'v'],
      0,
      0,
      0,
      [84, 2, 'f'],
      0,
      86,
      88,
      [91, 3, 'v'],
      0,
      0,
      88,
      86,
      0,
      84,
      83,
      [84, 3, 'g'],
      0,
      86,
      0,
      [86, 3, 'v'],
      0,
      0,
      83,
      [84, 2, 'f'],
      0,
      86,
      83,
      79,
      0,
      81,
      83,
      [86, 3, 'v'],
      0,
      83,
      0,
    ],
    leadB: [
      [88, 3, 'f'],
      0,
      0,
      86,
      [88, 2, 'g'],
      0,
      91,
      88,
      [86, 2, 'v'],
      0,
      84,
      86,
      [88, 3, 'v'],
      0,
      0,
      0,
      [91, 3, 'f'],
      0,
      0,
      88,
      [86, 2, 'g'],
      0,
      88,
      91,
      [86, 3, 'v'],
      0,
      0,
      83,
      84,
      86,
      88,
      0,
      [88, 3, 'f'],
      0,
      0,
      86,
      [88, 2, 'g'],
      0,
      91,
      88,
      86,
      0,
      83,
      86,
      [88, 3, 'v'],
      0,
      0,
      0,
      [93, 3, 'f'],
      0,
      0,
      91,
      [88, 2, 'g'],
      0,
      84,
      88,
      91,
      88,
      86,
      84,
      [81, 3, 'v'],
      0,
      84,
      88,
    ],
    harmonyB: [
      [84, 3],
      0,
      0,
      81,
      84,
      0,
      86,
      84,
      81,
      0,
      77,
      81,
      [84, 3],
      0,
      0,
      0,
      [86, 3],
      0,
      0,
      83,
      83,
      0,
      84,
      86,
      [83, 3],
      0,
      0,
      79,
      81,
      83,
      84,
      0,
      [83, 3],
      0,
      0,
      79,
      83,
      0,
      86,
      83,
      79,
      0,
      76,
      79,
      [83, 3],
      0,
      0,
      0,
      [88, 3],
      0,
      0,
      86,
      84,
      0,
      81,
      84,
      86,
      84,
      81,
      79,
      [76, 3],
      0,
      81,
      84,
    ],
    leadE: [
      [91, 2, 'f'],
      0,
      88,
      86,
      [84, 2, 'g'],
      86,
      88,
      91,
      [93, 3, 'v'],
      0,
      0,
      91,
      88,
      86,
      84,
      81,
      [88, 2, 'f'],
      86,
      83,
      79,
      [83, 2, 'g'],
      86,
      88,
      91,
      [95, 3, 'v'],
      0,
      0,
      91,
      88,
      86,
      83,
      79,
    ],
  },
};

function parseNoteToken(
  token: NoteToken | undefined,
): { note: number; dur: number; flag: string } | null {
  if (!token) return null;
  if (typeof token === 'number') return { note: token, dur: 1.45, flag: '' };
  return { note: token[0], dur: token[1] ?? 1.45, flag: token[2] ?? '' };
}

/**
 * Procedural Web Audio API Game Sound + Multi-Section Hyper-Chiptune Engine (SQP-031).
 * Strictly cosmetic audio driven by authoritative Rust cues & `cosmeticSeed`.
 */
export class QuantumRaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private engineBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicDuck: GainNode | null = null;
  private delaySend: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private uiBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineRunning = false;

  public muted = false;
  public musicMuted = false;
  public volume01 = 0.65;
  private rng: () => number;

  private activeTrackId: RaceTrackId = 'stanton';
  private musicMode: 'off' | 'countdown' | 'race' = 'off';
  private seqStep = 0;
  private nextNoteTime = 0;
  private seqInterval: number | null = null;
  private lastLeadNote = 0;

  constructor(cosmeticSeed = 441009) {
    this.rng = createDeterministicRng(cosmeticSeed);
  }

  unlock(): boolean {
    if (typeof window === 'undefined') return false;
    if (!this.ctx) {
      const ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!ctor) return false;
      this.ctx = new ctor();

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -6;
      limiter.knee.value = 10;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.11;

      this.masterGain = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.engineBus = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.musicDuck = this.ctx.createGain();
      this.uiBus = this.ctx.createGain();

      this.delaySend = this.ctx.createGain();
      this.delaySend.gain.value = 0.24;
      this.delayNode = this.ctx.createDelay(1.0);
      this.delayNode.delayTime.value = (60 / 158) * 0.75;
      const delayFilter = this.ctx.createBiquadFilter();
      delayFilter.type = 'bandpass';
      delayFilter.frequency.value = 1850;
      delayFilter.Q.value = 0.85;
      const delayFb = this.ctx.createGain();
      delayFb.gain.value = 0.25;

      this.delaySend.connect(this.delayNode);
      this.delayNode.connect(delayFilter);
      delayFilter.connect(delayFb);
      delayFb.connect(this.delayNode);
      delayFilter.connect(this.musicBus);

      this.sfxBus.gain.value = 0.85;
      this.engineBus.gain.value = 0.0;
      this.musicBus.gain.value = 0.34;
      this.musicDuck.gain.value = 1.0;
      this.uiBus.gain.value = 0.55;

      this.sfxBus.connect(this.masterGain);
      this.engineBus.connect(this.masterGain);
      this.musicBus.connect(this.musicDuck);
      this.musicDuck.connect(this.masterGain);
      this.uiBus.connect(this.masterGain);
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      this.applyMasterVolume();
      this.applyMusicMute();
      this.syncDelayTime();
      this.buildNoiseBuffer();
      this.startEngineHum();
      this.startSequencerLoop();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return true;
  }

  dispose(): void {
    if (this.seqInterval !== null) {
      window.clearInterval(this.seqInterval);
      this.seqInterval = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.engineRunning = false;
  }

  private syncDelayTime(): void {
    if (!this.delayNode || !this.ctx) return;
    const track = HYPER_TRACKS[this.activeTrackId] ?? HYPER_TRACKS.stanton;
    this.delayNode.delayTime.setTargetAtTime((60 / track.bpm) * 0.75, this.ctx.currentTime, 0.05);
  }

  setVolume(val01: number): void {
    this.volume01 = Math.max(0, Math.min(1, Number(val01) || 0));
    this.applyMasterVolume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterVolume();
  }

  setMusicMuted(muted: boolean): void {
    this.musicMuted = muted;
    this.applyMusicMute();
  }

  private applyMasterVolume(): void {
    if (!this.masterGain || !this.ctx) return;
    const gain = this.muted || this.volume01 <= 0 ? 0 : this.volume01 * this.volume01;
    this.masterGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.025);
  }

  private applyMusicMute(): void {
    if (!this.musicBus || !this.ctx) return;
    this.musicBus.gain.setTargetAtTime(this.musicMuted ? 0 : 0.34, this.ctx.currentTime, 0.05);
  }

  setMusicState(trackId: RaceTrackId, mode: 'off' | 'countdown' | 'race'): void {
    const trackChanged = trackId !== this.activeTrackId;
    const prevMode = this.musicMode;
    this.activeTrackId = trackId;
    if (trackChanged) {
      this.syncDelayTime();
      this.seqStep = 0;
      this.lastLeadNote = 0;
      if (this.ctx) this.nextNoteTime = this.ctx.currentTime + 0.04;
    } else if (prevMode === 'countdown' && mode === 'race') {
      this.seqStep = 32;
      this.lastLeadNote = 0;
      if (this.ctx) this.nextNoteTime = this.ctx.currentTime + 0.02;
    } else if (prevMode === 'off' && mode !== 'off') {
      this.seqStep = 0;
      this.lastLeadNote = 0;
      if (this.ctx) this.nextNoteTime = this.ctx.currentTime + 0.04;
    }
    this.musicMode = mode;
  }

  private duckMusicTemporarily(durationSec = 0.5): void {
    if (!this.musicDuck || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.musicDuck.gain.cancelScheduledValues(now);
    this.musicDuck.gain.setTargetAtTime(0.46, now, 0.02);
    this.musicDuck.gain.setTargetAtTime(1.0, now + durationSec, 0.14);
  }

  private buildNoiseBuffer(): void {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * 1.8);
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = this.rng() * 2 - 1;
    this.noiseBuffer = buf;
  }

  private startEngineHum(): void {
    if (this.engineRunning || !this.ctx || !this.engineBus) return;
    this.engineRunning = true;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.value = 72;
    osc2.frequency.value = 144.5;
    filter.type = 'lowpass';
    filter.frequency.value = 260;
    filter.Q.value = 2.4;
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(this.engineBus);
    osc1.start();
    osc2.start();
    this.engineOsc1 = osc1;
    this.engineOsc2 = osc2;
    this.engineFilter = filter;
  }

  /** Strict engine stop (`0.0`) when finished or in lobby! */
  updateEngine(
    speedRatio: number,
    isTurbo: boolean,
    inAnomaly: boolean,
    isRacing: boolean,
    isCountdown = false,
  ): void {
    if (
      !this.ctx ||
      !this.engineRunning ||
      !this.engineBus ||
      !this.engineOsc1 ||
      !this.engineOsc2 ||
      !this.engineFilter ||
      this.ctx.state !== 'running'
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!isRacing && !isCountdown) {
      this.engineBus.gain.setTargetAtTime(0.0, now, 0.06);
      return;
    }
    if (isCountdown) {
      this.engineBus.gain.setTargetAtTime(0.05, now, 0.08);
      this.engineOsc1.frequency.setTargetAtTime(56, now, 0.1);
      this.engineOsc2.frequency.setTargetAtTime(112.5, now, 0.1);
      this.engineFilter.frequency.setTargetAtTime(180, now, 0.1);
      return;
    }
    this.engineBus.gain.setTargetAtTime(isTurbo ? 0.2 : 0.11, now, 0.08);
    const clamped = Math.max(0.14, Math.min(1.8, speedRatio));
    const baseFreq = (68 + clamped * 54) * (isTurbo ? 1.32 : 1.0) * (inAnomaly ? 0.72 : 1.0);
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.09);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.09);
    this.engineFilter.frequency.setTargetAtTime(
      isTurbo ? 640 : inAnomaly ? 175 : 265 + clamped * 150,
      now,
      0.09,
    );
  }

  private startSequencerLoop(): void {
    if (this.seqInterval !== null || !this.ctx) return;
    this.nextNoteTime = this.ctx.currentTime + 0.05;
    this.seqInterval = window.setInterval(() => {
      if (
        !this.ctx ||
        this.ctx.state !== 'running' ||
        this.musicMode === 'off' ||
        this.musicMuted
      ) {
        if (this.ctx) this.nextNoteTime = this.ctx.currentTime + 0.05;
        return;
      }
      const track = HYPER_TRACKS[this.activeTrackId] ?? HYPER_TRACKS.stanton;
      const stepSec = 60 / track.bpm / 4;
      if (this.nextNoteTime < this.ctx.currentTime - 0.22) {
        this.nextNoteTime = this.ctx.currentTime + 0.03;
      }
      while (this.nextNoteTime < this.ctx.currentTime + 0.15) {
        this.scheduleStep(track, this.seqStep, this.nextNoteTime, stepSec);
        this.nextNoteTime += stepSec;
        if (this.musicMode === 'countdown') {
          this.seqStep = (this.seqStep + 1) % 32;
        } else {
          this.seqStep += 1;
          if (this.seqStep >= 256) this.seqStep = 32;
        }
      }
    }, 30);
  }

  private scheduleStep(track: HyperTrackDef, step: number, time: number, stepSec: number): void {
    if (!this.ctx || !this.musicBus) return;
    const bar = Math.floor(step / 16);
    const barStep = step % 16;
    const chord = track.chords[bar] ?? track.chords[0]!;
    const isCountdown = this.musicMode === 'countdown';
    const isIntro = !isCountdown && bar < 2;
    const isDropA = !isCountdown && bar >= 2 && bar < 6;
    const isChorusB = !isCountdown && bar >= 6 && bar < 10;
    const isBreakC = !isCountdown && bar >= 10 && bar < 12;
    const isBuildD = !isCountdown && bar >= 12 && bar < 14;
    const isClimaxE = !isCountdown && bar >= 14;

    if (barStep === 0 && (bar === 2 || bar === 6 || bar === 14) && !isCountdown) {
      this.triggerCrash(time, bar === 14 ? 0.22 : 0.17);
    }
    if (barStep === 0 && (bar === 1 || bar === 12) && !isCountdown) {
      this.triggerNoiseRiser(time, stepSec * (bar === 12 ? 32 : 16), bar === 12 ? 0.15 : 0.09);
    }

    const kickActive =
      isDropA ||
      isChorusB ||
      isClimaxE ||
      (isIntro && bar === 1 && barStep < 12) ||
      (isCountdown && barStep % 8 === 0);
    if (
      kickActive &&
      barStep % 4 === 0 &&
      !((bar === 5 || bar === 9 || bar === 15) && barStep >= 14)
    ) {
      this.triggerKick(time, isCountdown ? 0.22 : isClimaxE ? 0.42 : 0.37);
    }
    if ((isDropA || isChorusB || isClimaxE) && (barStep === 4 || barStep === 12)) {
      this.triggerSnareClap(time, isClimaxE ? 0.23 : 0.19);
    }
    if (isBuildD && (bar === 12 ? barStep % 2 === 0 : true)) {
      const prog = ((bar - 12) * 16 + barStep) / 32;
      this.triggerSnareClap(time, 0.14 + prog * 0.09, 1.0 + prog * 0.48);
      if (bar === 13 && barStep >= 8 && barStep < 15) {
        this.triggerSnareClap(time + stepSec * 0.5, 0.2, 1.48);
      }
    }
    if (!isBreakC) {
      if (barStep % 4 === 2 && !isCountdown) {
        this.triggerHat(time, true, 0.085);
      } else if (barStep % 2 === 1 && !isBuildD) {
        this.triggerHat(time, false, 0.055);
      }
    }

    if (!isBreakC) {
      const patVal = track.bassPattern[barStep] ?? 0;
      if (patVal > 0) {
        const note = patVal === 2 ? chord.bass + 12 : chord.bass;
        const sc = kickActive && barStep % 4 === 0 ? 0.55 : 1.0;
        this.triggerBass(
          note,
          time,
          stepSec * 0.9,
          isCountdown ? 620 : 1750,
          (isCountdown ? 0.17 : 0.27) * sc,
        );
      }
    }

    if ((isDropA || isChorusB || isClimaxE || isIntro) && barStep % 4 === 2) {
      this.triggerSupersawStab(
        chord.notes,
        time,
        stepSec * 2.0,
        isChorusB || isClimaxE ? 3700 : 2800,
        0.072,
      );
    }

    const arpIdx = track.arpOrder[barStep] ?? 0;
    const arpMidi =
      (chord.notes[arpIdx % chord.notes.length] ?? 60) +
      (barStep >= 8 && (isChorusB || isClimaxE) ? 12 : 0);
    this.triggerArp(
      arpMidi,
      time,
      stepSec * 0.85,
      isBreakC ? 'triangle' : 'square',
      isBreakC ? 2200 : 3500,
      0.065,
    );

    if (isDropA) {
      const tok = parseNoteToken(track.leadA[(bar - 2) * 16 + barStep]);
      if (tok) this.triggerLead(track, tok, time, stepSec, 0.14, false);
    } else if (isChorusB) {
      const tok = parseNoteToken(track.leadB[(bar - 6) * 16 + barStep]);
      if (tok) this.triggerLead(track, tok, time, stepSec, 0.15, false);
      const harm = parseNoteToken(track.harmonyB[(bar - 6) * 16 + barStep]);
      if (harm) this.triggerHarmony(track, harm, time, stepSec, 0.072);
    } else if (isClimaxE) {
      const tok = parseNoteToken(track.leadE[(bar - 14) * 16 + barStep]);
      if (tok) this.triggerLead(track, tok, time, stepSec, 0.16, true);
    }
  }

  private triggerLead(
    track: HyperTrackDef,
    tok: { note: number; dur: number; flag: string },
    time: number,
    stepSec: number,
    amp: number,
    highBoost: boolean,
  ): void {
    if (!this.ctx || !this.musicBus) return;
    const dur = Math.max(stepSec * 0.9, tok.dur * stepSec);
    const hz = midiHz(tok.note);
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = track.leadWave;
    osc2.type = track.subLeadWave;
    osc1.detune.value = -7;
    osc2.detune.value = 7;
    if (tok.flag === 'f') {
      const gHz = midiHz(tok.note - 2);
      osc1.frequency.setValueAtTime(gHz, time);
      osc1.frequency.setValueAtTime(hz, time + stepSec * 0.36);
      osc2.frequency.setValueAtTime(gHz * (highBoost ? 0.5 : 1), time);
      osc2.frequency.setValueAtTime(hz * (highBoost ? 0.5 : 1), time + stepSec * 0.36);
    } else if (tok.flag === 'g' && this.lastLeadNote > 0) {
      const pHz = midiHz(this.lastLeadNote);
      osc1.frequency.setValueAtTime(pHz, time);
      osc1.frequency.exponentialRampToValueAtTime(hz, time + Math.min(0.055, stepSec * 0.55));
      osc2.frequency.setValueAtTime(pHz * (highBoost ? 0.5 : 1), time);
      osc2.frequency.exponentialRampToValueAtTime(
        hz * (highBoost ? 0.5 : 1),
        time + Math.min(0.055, stepSec * 0.55),
      );
    } else {
      osc1.frequency.setValueAtTime(hz, time);
      osc2.frequency.setValueAtTime(hz * (highBoost ? 0.5 : 1), time);
    }
    this.lastLeadNote = tok.note;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4800, time);
    lp.frequency.exponentialRampToValueAtTime(2800, time + dur);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(amp, time + 0.009);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur + 0.03);
    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(env);
    env.connect(this.musicBus);
    if (this.delaySend) env.connect(this.delaySend);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.04);
    osc2.stop(time + dur + 0.04);
  }

  private triggerHarmony(
    track: HyperTrackDef,
    tok: { note: number; dur: number },
    time: number,
    stepSec: number,
    amp: number,
  ): void {
    if (!this.ctx || !this.musicBus) return;
    const dur = Math.max(stepSec * 0.9, tok.dur * stepSec);
    const osc = this.ctx.createOscillator();
    osc.type = track.harmonyWave;
    osc.frequency.setValueAtTime(midiHz(tok.note), time);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(amp, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur + 0.02);
    osc.connect(lp);
    lp.connect(env);
    env.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  private triggerSupersawStab(
    notes: readonly number[],
    time: number,
    dur: number,
    cutoffHz: number,
    amp: number,
  ): void {
    if (!this.ctx || !this.musicBus) return;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoffHz * 0.65, time);
    lp.frequency.exponentialRampToValueAtTime(cutoffHz, time + 0.05);
    lp.frequency.exponentialRampToValueAtTime(Math.max(420, cutoffHz * 0.45), time + dur);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(amp, time + 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, time + dur);
    lp.connect(env);
    env.connect(this.musicBus);
    for (let i = 0; i < Math.min(3, notes.length); i++) {
      const hz = midiHz(notes[i] ?? 60);
      for (const det of [-9, 9]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(hz, time);
        osc.detune.value = det;
        osc.connect(lp);
        osc.start(time);
        osc.stop(time + dur + 0.02);
      }
    }
  }

  private triggerBass(
    midiNote: number,
    time: number,
    dur: number,
    cutoffHz: number,
    amp: number,
  ): void {
    if (!this.ctx || !this.musicBus) return;
    const hz = midiHz(midiNote);
    const sub = this.ctx.createOscillator();
    const saw = this.ctx.createOscillator();
    sub.type = 'sine';
    saw.type = 'sawtooth';
    sub.frequency.setValueAtTime(hz, time);
    saw.frequency.setValueAtTime(hz, time);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoffHz, time);
    lp.frequency.exponentialRampToValueAtTime(240, time + dur * 0.85);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, time);
    sg.gain.linearRampToValueAtTime(amp, time + 0.006);
    sg.gain.exponentialRampToValueAtTime(0.001, time + dur);
    sub.connect(sg);
    saw.connect(lp);
    lp.connect(sg);
    sg.connect(this.musicBus);
    sub.start(time);
    saw.start(time);
    sub.stop(time + dur + 0.015);
    saw.stop(time + dur + 0.015);
  }

  private triggerArp(
    midiNote: number,
    time: number,
    dur: number,
    wave: OscillatorType,
    cutoffHz: number,
    amp: number,
  ): void {
    if (!this.ctx || !this.musicBus) return;
    const osc = this.ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(midiHz(midiNote), time);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoffHz;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(amp, time + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + dur + 0.015);
  }

  private triggerKick(time: number, amp: number): void {
    if (!this.ctx || !this.musicBus) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(185, time);
    osc.frequency.exponentialRampToValueAtTime(44, time + 0.058);
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.125);
    osc.connect(g);
    g.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + 0.135);
  }

  private triggerSnareClap(time: number, amp: number, pitchMul = 1.0): void {
    if (!this.ctx || !this.musicBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2200 * pitchMul;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(amp, time);
    ng.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.musicBus);
    src.start(time);
    src.stop(time + 0.11);
  }

  private triggerHat(time: number, isOpen: boolean, amp: number): void {
    if (!this.ctx || !this.musicBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = isOpen ? 5600 : 7600;
    const g = this.ctx.createGain();
    const dur = isOpen ? 0.11 : 0.032;
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicBus);
    src.start(time);
    src.stop(time + dur + 0.01);
  }

  private triggerCrash(time: number, amp: number): void {
    if (!this.ctx || !this.musicBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3900;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(amp, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.8);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicBus);
    src.start(time);
    src.stop(time + 0.84);
  }

  private triggerNoiseRiser(time: number, dur: number, amp: number): void {
    if (!this.ctx || !this.musicBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(380, time);
    bp.frequency.exponentialRampToValueAtTime(6400, time + dur);
    bp.Q.value = 2.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, time);
    g.gain.exponentialRampToValueAtTime(amp, time + dur * 0.94);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.musicBus);
    src.start(time);
    src.stop(time + dur + 0.02);
  }

  private pitchVar(spread = 0.06): number {
    return 1 + (this.rng() * 2 - 1) * spread;
  }

  playCountdownBeep(isGo = false): void {
    if (!this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (!isGo) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(495, now + 0.18);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.3, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(g);
      g.connect(this.uiBus);
      osc.start(now);
      osc.stop(now + 0.24);
      return;
    }
    [523.25, 659.25, 783.99, 1046.5].forEach((freq) => {
      if (!this.ctx || !this.uiBus) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.2, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
      osc.connect(g);
      g.connect(this.uiBus);
      osc.start(now);
      osc.stop(now + 0.65);
    });
    this.playTurbo();
  }

  playTurbo(): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const v = this.pitchVar(0.05);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140 * v, now);
    osc.frequency.exponentialRampToValueAtTime(520 * v, now + 0.4);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.55);
  }

  playExplosion(): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    this.duckMusicTemporarily(0.5);
    const now = this.ctx.currentTime;
    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125 * this.pitchVar(0.07), now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.62);
    sg.gain.setValueAtTime(0.6, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    sub.connect(sg);
    sg.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.75);
  }

  playShield(shatter = false): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = shatter ? [880, 620, 340] : [440, 660, 990];
    notes.forEach((f, i) => {
      if (!this.ctx || !this.sfxBus) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = shatter ? 'sawtooth' : 'sine';
      const t0 = now + i * 0.045;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.22, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.25);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + 0.28);
    });
  }

  playWormLatch(doubleGrab = false): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const growl = this.ctx.createOscillator();
    const gg = this.ctx.createGain();
    growl.type = 'sawtooth';
    growl.frequency.setValueAtTime(doubleGrab ? 195 : 150, now);
    growl.frequency.exponentialRampToValueAtTime(52, now + 0.35);
    gg.gain.setValueAtTime(0.001, now);
    gg.gain.linearRampToValueAtTime(0.34, now + 0.025);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    growl.connect(gg);
    gg.connect(this.sfxBus);
    growl.start(now);
    growl.stop(now + 0.42);
  }

  playShipBump(): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240 * this.pitchVar(0.1), now);
    osc.frequency.exponentialRampToValueAtTime(78, now + 0.09);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playPhaseJump(): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.18);
    osc.frequency.exponentialRampToValueAtTime(1280, now + 0.4);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.3, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  playBlackHoleWarp(): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.4);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  playVictoryFanfare(): void {
    if (!this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, idx) => {
      if (!this.ctx || !this.uiBus) return;
      const t0 = now + idx * 0.085;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.2, t0 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.62);
      osc.connect(g);
      g.connect(this.uiBus);
      osc.start(t0);
      osc.stop(t0 + 0.65);
    });
  }
}
