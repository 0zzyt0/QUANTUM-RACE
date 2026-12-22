import type {
  DataHackOverlayPayload,
  RewardKind,
} from '@quantum-race/suit-renderers/minigame-models';
import { invoke } from './core';

export interface DataHackConfig {
  rules: { entryCostQc: number; prizeKind: RewardKind; prizeAmount: number };
  lobbySeconds: number;
  safetySeconds: number;
  category: string;
}
// Only supplied to open. Never part of a status, config or OBS snapshot.
export interface DataHackSource {
  kind: 'manual' | 'bank';
  text: string;
}
export interface DataHackView extends Omit<DataHackOverlayPayload, 'phase'> {
  id: string;
  phase: Exclude<DataHackOverlayPayload['phase'], 'idle' | 'reveal'> | 'cancelled';
  end: 'solved' | 'noWinner' | 'owner' | 'offline' | 'noPlayers' | 'paused' | 'ineligible' | null;
  activeCount: number;
  config: DataHackConfig;
}
export interface DataHackStatus {
  live: boolean;
  datahack: DataHackView | null;
}
export const datahackIpc = {
  getState: () => invoke<DataHackStatus>('datahack_get_state'),
  open: (config: DataHackConfig, source: DataHackSource) =>
    invoke<DataHackView>('datahack_open', { config, source }),
  cancel: (id: string) => invoke<DataHackView>('datahack_cancel', { id }),
};
