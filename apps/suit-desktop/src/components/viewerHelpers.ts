/**
 * Pure client-side formatting and validation helpers for Viewer & Quarantine UI.
 * All authoritative eligibility and persistence checks stay in Rust (`suit-economy`).
 */
import { isIpcError } from '../ipc';

export const MIN_AUDIT_REASON_LEN = 3;
export const MAX_AUDIT_REASON_LEN = 280;

/** Normalize Twitch login input: trim, strip leading '@', lowercase. */
export function normalizeViewerLogin(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export type ReasonValidation =
  | { ok: true; trimmed: string }
  | { ok: false; errorKey: 'viewers.errors.reasonTooShort' | 'viewers.errors.reasonTooLong' };

/** Pre-validate quarantine audit reason matching Rust's AUDIT_REASON_REQUIRED (>= 3 chars). */
export function validateQuarantineReason(raw: string): ReasonValidation {
  const trimmed = raw.trim();
  if (trimmed.length < MIN_AUDIT_REASON_LEN) {
    return { ok: false, errorKey: 'viewers.errors.reasonTooShort' };
  }
  if (trimmed.length > MAX_AUDIT_REASON_LEN) {
    return { ok: false, errorKey: 'viewers.errors.reasonTooLong' };
  }
  return { ok: true, trimmed };
}

export interface MappedEconomyError {
  key: string;
  code?: string;
  detail?: string;
}

const KNOWN_ERROR_KEYS: Record<string, string> = {
  AUDIT_REASON_REQUIRED: 'viewers.errors.reasonTooShort',
  NOT_FOUND: 'viewers.errors.notFound',
  INVALID_STATE_TRANSITION: 'viewers.errors.alreadyInState',
  INVALID_ARGUMENT: 'viewers.errors.invalidInput',
  BLACKLISTED: 'viewers.errors.blacklisted',
  QUARANTINED: 'viewers.errors.quarantined',
};

/** Map Rust `IpcError` codes from `economy_*` commands to localized UI keys. */
export function mapEconomyError(err: unknown): MappedEconomyError {
  if (isIpcError(err)) {
    const mapped = KNOWN_ERROR_KEYS[err.code];
    return {
      key: mapped ?? 'viewers.errors.generic',
      code: err.code,
      detail: err.message,
    };
  }
  return { key: 'viewers.errors.generic' };
}
