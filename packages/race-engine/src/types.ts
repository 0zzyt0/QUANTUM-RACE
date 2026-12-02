/** Version of the plan format and choreography rules. Stored with every race for replays. */
export const RACE_PLAN_VERSION = 'QR-RACE-V1';

export type ScenarioId = 'solar-storm';

export type PhaseId = 'briefing' | 'fleet' | 'launch' | 'asteroids' | 'storm' | 'final' | 'victory';

export const PHASE_ORDER: readonly PhaseId[] = [
  'briefing',
  'fleet',
  'launch',
  'asteroids',
  'storm',
  'final',
  'victory',
];

/** One entry of the official, already-locked participant list. */
export interface RacePilot {
  /** Public Twitch login, the identity used by the draw snapshot. */
  name: string;
  /** Twitch display name shown on screen. */
  displayName: string;
  /** Tickets (draw weight). Shown as Quantum Boost potential; never changes the result. */
  weight: number;
}

export interface RaceInput {
  participants: readonly RacePilot[];
  /**
   * The OFFICIAL winner, decided by the giveaway engine before the race.
   * The race engine has no authority to choose or change it.
   */
  winnerName: string;
  /** 32-bit cinematic seed. Official races derive it from public draw data. */
  seed: number;
  durationMs?: number;
  scenario?: ScenarioId;
}

export interface RacePhase {
  id: PhaseId;
  startMs: number;
  endMs: number;
}

export interface ShipPlan {
  name: string;
  displayName: string;
  weight: number;
  /** Exact share of tickets, as a reduced fraction "weight/total" for display. */
  chance: { weight: number; total: number };
  /** Hue 0–359, spread so neighbouring ships differ. */
  hue: number;
  /** Lateral lane offset inside the flight corridor, each in [-1, 1]. */
  lane: { x: number; y: number };
  /** Visual Quantum Boost charges (more tickets → more charges). Cosmetic only. */
  boostCharges: number;
  /** Visual energy reserve in [0.15, 1] (more tickets → higher). Cosmetic only. */
  energy: number;
  /**
   * Track progress in [0, 1] sampled every `plan.stepMs` from `plan.motionStartMs`
   * to `plan.finishMs`. Non-decreasing. Only the winner ever reaches 1.
   */
  progress: number[];
  /** Times (ms) the ship fires a Quantum Boost. */
  boosts: number[];
  /** Times (ms) the ship clips an asteroid without being destroyed. */
  hits: number[];
  eliminatedAtMs: number | null;
  eliminationCause: 'asteroid' | 'storm' | null;
  /** 1 for the winner, 2..F for the other finalists, null for eliminated ships. */
  finishRank: number | null;
}

export type RaceEventType =
  | 'phase'
  | 'countdown'
  | 'launch'
  | 'quantum_boost'
  | 'asteroid_collision'
  | 'shield_damage'
  | 'engine_failure'
  | 'overtake'
  | 'storm_critical'
  | 'ship_eliminated'
  | 'finalists'
  | 'final_jump'
  | 'impossible_jump'
  | 'winner_revealed';

export interface RaceEvent {
  t: number;
  type: RaceEventType;
  ship?: string;
  /** Extra data, e.g. { phase }, { position }, { remaining }. */
  data?: Record<string, string | number>;
}

export interface RacePlan {
  version: typeof RACE_PLAN_VERSION;
  scenario: ScenarioId;
  seed: number;
  durationMs: number;
  phases: RacePhase[];
  motionStartMs: number;
  finishMs: number;
  stepMs: number;
  totalWeight: number;
  winnerName: string;
  /** Winner first, then the other finalists in finishing order. */
  finalists: string[];
  /** The winner held exactly one ticket while others held more. */
  impossibleJump: boolean;
  /** Storm front progress, sampled like `ShipPlan.progress` (may start negative). */
  storm: number[];
  /** Ships in canonical order (ASCII order of `name`). */
  ships: ShipPlan[];
  /** Commentary-worthy events in time order (a curated subset for large fleets). */
  events: RaceEvent[];
}
