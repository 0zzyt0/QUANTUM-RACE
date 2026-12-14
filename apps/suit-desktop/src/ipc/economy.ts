/** `economy_*` commands. Owner: Claude. */
import { invoke } from './core';

/** QC = unified QP (giveaway + loyalty buckets); Tickets = permanent wallet. */
export interface GlobalBalances {
  qc: number;
  tickets: number;
  wallets: number;
}

export const economyIpc = {
  getGlobalBalances: () => invoke<GlobalBalances>('economy_get_global_balances'),
};
