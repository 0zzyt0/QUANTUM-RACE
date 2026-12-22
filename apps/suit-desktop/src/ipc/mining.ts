/** SQP-047b. Only Rust places the rocks, applies picks and pays. */
import type {
  MiningOverlayPayload,
  RewardKind,
} from '@quantum-race/suit-renderers/minigame-models';
import { invoke } from './core';

export interface MiningReward {
  kind: RewardKind;
  amount: number;
}

/** Mirrors Rust `mining::Config` (ADR-0023 §9, owner decisions of 2026-12-22). */
export interface MiningOpenConfig {
  /** 0–10,000 QC; below a QC prize. */
  entryFeeQc: number;
  /** 1–100,000 QC or 1–1,000 Tickets, to each nugget finder. */
  prize: MiningReward;
  /** 0 pays nothing; to each survivor of 3 rounds without the nugget. */
  consolation: MiningReward;
  /** 0–100,000 QC, at most the player's balance. Destroyed. */
  penaltyQc: number;
  /** 15–600. */
  lobbySeconds: number;
  /** 15–180. */
  roundSeconds: number;
}

export type MiningEnd =
  'nugget' | 'consolation' | 'allEliminated' | 'owner' | 'offline' | 'noPlayers' | 'paused';

export interface MiningView extends Omit<MiningOverlayPayload, 'phase'> {
  id: string;
  phase: Exclude<MiningOverlayPayload['phase'], 'idle'> | 'cancelled';
  end: MiningEnd | null;
  config: MiningOpenConfig;
}

export interface MiningStatus {
  live: boolean;
  mining: MiningView | null;
}

export const miningIpc = {
  getState: () => invoke<MiningStatus>('mining_get_state'),
  open: (config: MiningOpenConfig) => invoke<MiningView>('mining_open', { config }),
  cancel: (id: string) => invoke<MiningView>('mining_cancel', { id }),
};
