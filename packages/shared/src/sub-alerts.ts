/**
 * QR-055: on-stream alerts for subs, renewals and gifted subs (spec §10:
 * QUANTUM ENERGY SURGE / COMMUNITY FLEET BOOST / LEGENDARY CONTRIBUTION
 * DETECTED). Built only from committed history rows; the purchaser of an
 * anonymous gift is never present (`name: null`); no payment identifiers.
 */
export type SubAlertLevel = 'surge' | 'boost' | 'legendary';

export interface SubAlert {
  /** Opaque, stable per occurrence (played once per id). */
  id: string;
  level: SubAlertLevel;
  kind: 'sub' | 'resub' | 'gift';
  /** Display name; null for an anonymous gift. */
  name: string | null;
  tier: 1 | 2 | 3;
  quantity: number | null;
  months: number | null;
  loyaltyQp: number;
  at: number;
  /**
   * Review S2: when the card starts on screen (server/app clock). One
   * authoritative schedule: cards never overlap (≥ SUB_ALERT_SLOT_MS apart) and
   * the matching `subs.*` cue is stamped with the same time.
   */
  showAt: number;
}

/** Card on screen (ms) and the slot each alert takes (card + gap). */
export const SUB_ALERT_SHOW_MS = 7_000;
export const SUB_ALERT_SLOT_MS = 7_600;

/** Alerts kept in the public state (newest last). */
export const SUB_ALERTS_KEPT = 10;

export interface SubAlertsPublicState {
  type: 'subalerts';
  scope: 'subalerts';
  v: 1;
  serverNow: number;
  epoch: string;
  seq: number;
  mode: 'production' | 'demo' | null;
  alerts: SubAlert[];
}

/** Which headline a gift/sub gets (gifts: ≥20 legendary, ≥5 boost). */
export function subAlertLevel(kind: SubAlert['kind'], quantity: number | null): SubAlertLevel {
  if (kind !== 'gift') return 'surge';
  const q = quantity ?? 1;
  return q >= 20 ? 'legendary' : q >= 5 ? 'boost' : 'surge';
}
