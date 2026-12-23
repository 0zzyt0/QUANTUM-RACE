/** SQP-034. Only the server computes answers, times, ranks and payouts. */
import type {
  QuizOverlayPayload,
  QuizTvVisualConfig,
  RewardKind,
} from '@quantum-race/suit-renderers/minigame-models';
import { invoke } from './core';

export interface LiveQuizConfig {
  feeKind: RewardKind;
  fee: number;
  prizeKind: RewardKind;
  prizes: [number, number, number];
  lobbySeconds: number;
  questionSeconds: number;
  safetySeconds: number;
  revealSeconds: number;
  rounds: number;
  shields: boolean;
  acknowledgeAdvantage: boolean;
}
// Old snapshots may contain three placements or a ticket fee.
// New sessions accept one full prize and a free or QC entry only.
export type QuizOpenConfig = LiveQuizConfig & {
  feeKind: 'qc';
  prizes: [number, 0, 0];
};
export interface QuizView extends Omit<QuizOverlayPayload, 'phase'> {
  id: string;
  phase: Exclude<QuizOverlayPayload['phase'], 'idle'> | 'cancelled';
  end: 'offline' | 'owner' | 'tooFew' | 'paused' | 'noCorrectAnswers' | 'noEligibleSurvivor' | null;
  config: LiveQuizConfig;
}
export interface QuizStatus {
  live: boolean;
  quiz: QuizView | null;
}
export const quizIpc = {
  getState: () => invoke<QuizStatus>('quiz_get_state'),
  open: (config: QuizOpenConfig, bank: string) => invoke<QuizView>('quiz_open', { config, bank }),
  cancel: (id: string) => invoke<QuizView>('quiz_cancel', { id }),
  getVisualSettings: () => invoke<QuizTvVisualConfig>('quiz_get_visual_settings'),
  setVisualSettings: (settings: QuizTvVisualConfig) =>
    invoke<QuizTvVisualConfig>('quiz_set_visual_settings', { settings }),
};
