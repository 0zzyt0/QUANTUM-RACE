import type { ShipId } from './ships.js';
/**
 * QR-027: what the STAR CITIZEN QUIZ! OBS source receives. Sanitized and
 * read-only: Twitch display names, alive/shield flags, the question being
 * shown and — only once that question is closed — its correct letter.
 * Never ids, never the answers of individual viewers, never the bank.
 */
export type QuizOptionLabel = 'A' | 'B' | 'C' | 'D';

export interface QuizPublicPilot {
  /** Stable index in join order (for ship colours and positions). */
  n: number;
  name: string;
  alive: boolean;
  shields: number;
  /** Question number at which the ship crashed (null = still flying). */
  crashedAt: number | null;
  /** QR-056: hangar ship (cosmetic only). */
  ship: ShipId;
}

export interface QuizPublicState {
  type: 'quiz';
  scope: 'quiz';
  v: 1;
  serverNow: number;
  epoch: string;
  seq: number;
  /** null = no quiz to show (the source stays transparent). */
  session: string | null;
  mode: 'production' | 'demo' | null;
  phase: 'LOBBY' | 'QUESTION' | 'REVEAL' | 'FINISHED' | 'ABANDONED' | null;
  pilots: QuizPublicPilot[];
  /** Pilots not listed because the list is capped (large lobbies). */
  hiddenPilots: number;
  alive: number;
  question: {
    number: number;
    level: string;
    category: string;
    text: string;
    options: Array<{ label: QuizOptionLabel; text: string }>;
    openedAt: number;
    closesAt: number;
    answered: number;
    correctLabel: QuizOptionLabel | null;
    explanation: string | null;
    voided: boolean;
  } | null;
  /** Ships that crashed on the last closed question. */
  crashed: number[];
  podium: Array<{ position: number; name: string; score: number }>;
}

export const QUIZ_OVERLAY_MAX_PILOTS = 200;
