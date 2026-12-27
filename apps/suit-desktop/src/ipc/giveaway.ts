/** SQP-049. Only Rust takes entries, refunds and draws the winner. */
import { invoke } from './core';

/** Mirrors Rust `store::NewGiveaway`. */
export interface GiveawayOpenInput {
  /** 1–80 characters. */
  name: string;
  /** Public: free, once, open to non-followers. Monthly: followers spend Tickets. */
  isPublic: boolean;
  /** 1–120 characters. */
  prizeLabel: string;
  /** When entries close (Unix ms), 1 minute to 62 days from now. */
  closesAt: number;
}

export type GiveawayState = 'open' | 'closed' | 'drawn' | 'cancelled' | 'no_winner';

export interface GiveawayEntrant {
  displayName: string;
  weight: number;
}

/** Mirrors Rust `store::View`. No user ids; the winner only once `drawn`. */
export interface GiveawayView {
  id: string;
  name: string;
  state: GiveawayState;
  isPublic: boolean;
  prizeLabel: string;
  opensAtMs: number;
  closesAtMs: number;
  participantCount: number;
  totalWeight: number;
  entryCommand: '!registrar';
  winnerDisplayName: string | null;
  winnerWeight: number | null;
  excludedCount: number | null;
  cancelReason: string | null;
  /** The largest entrants (console only). */
  entrants: GiveawayEntrant[];
}

export interface GiveawayStatus {
  giveaway: GiveawayView | null;
  /** Whether an OBS browser source is currently connected to `/overlay/giveaway` (`SQP-084`). */
  obsConnected?: boolean;
  /** Whether `/overlay/giveaway` is currently active & visible in OBS (`SQP-084`). */
  obsVisible?: boolean;
  /** Launch counter (`0` = drawn, waiting for streamer launch; `>= 1` = launched in OBS). */
  rouletteLaunchSeq?: number;
}

export const giveawayIpc = {
  getState: () => invoke<GiveawayStatus>('giveaway_get_state'),
  open: (input: GiveawayOpenInput) => invoke<GiveawayView>('giveaway_open', { input }),
  close: (id: string) => invoke<GiveawayView>('giveaway_close', { id }),
  cancel: (id: string, reason: string) => invoke<GiveawayView>('giveaway_cancel', { id, reason }),
  draw: (id: string) => invoke<GiveawayView>('giveaway_draw', { id }),
  launchRoulette: (id: string) => invoke<GiveawayStatus>('giveaway_launch_roulette', { id }),
};
