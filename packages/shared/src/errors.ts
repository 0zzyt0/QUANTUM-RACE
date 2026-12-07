/**
 * Stable, machine-readable error codes. UI and chat responses translate these
 * via the locale files — never show raw messages to viewers.
 */
export type DomainErrorCode =
  | 'INVALID_ARGUMENT'
  | 'NOT_FOUND'
  | 'DUPLICATE_EVENT'
  | 'INSUFFICIENT_QP'
  | 'NEGATIVE_BALANCE'
  | 'SEASON_NOT_OPEN'
  | 'SEASON_LOCKED'
  | 'TICKET_LIMIT_REACHED'
  | 'INVALID_STATE_TRANSITION'
  | 'AUDIT_REASON_REQUIRED'
  | 'DEMO_ONLY'
  | 'PRODUCTION_ONLY'
  | 'INTEGRITY_ERROR'
  | 'OUT_OF_RANGE'
  | 'CANCELLED'
  | 'NO_CHANGES'
  | 'CONFLICT'
  | 'RULES_FROZEN'
  | 'EARNING_PAUSED'
  | 'RACE_NOT_READY'
  | 'DRAW_WINDOW_EXPIRED'
  | 'COIN_PRESENTING'
  | 'IMAGE_REJECTED'
  | 'INVALID_DATE'
  | 'GIVEAWAY_RUNNING'
  | 'ENTRIES_STILL_OPEN'
  | 'PUBLICATION_MISSING'
  | 'OFFICIAL_NOT_APPROVED'
  | 'EXPORT_NOT_READY'
  | 'PUBLICATION_FAILED'
  | 'SECURE_STORAGE_UNAVAILABLE';

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: DomainErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}
