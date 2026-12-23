import type { EarningSettings, IpcError } from '../ipc';

export type EarningField = keyof EarningSettings;

export interface EarningFieldBound {
  readonly min: number;
  readonly max: number;
}

export const EARNING_FIELD_ORDER: readonly EarningField[] = [
  'qcPerMinute',
  'intervalMinutes',
  'qcPerBit',
  'qcPerGiftSub',
  'qcPerTicket',
];

/**
 * Authoritative editor bounds from `crates/suit-economy/src/earning.rs` (`SQP-008`).
 * Rust always enforces these limits on save; mirrored here for instant form feedback.
 */
export const EARNING_FIELD_BOUNDS: Record<EarningField, EarningFieldBound> = {
  qcPerMinute: { min: 0, max: 100_000 },
  intervalMinutes: { min: 1, max: 60 },
  qcPerBit: { min: 0, max: 1_000 },
  qcPerGiftSub: { min: 0, max: 1_000_000 },
  qcPerTicket: { min: 1, max: 10_000_000 },
};

export type EarningDraft = Record<EarningField, string>;

const INTEGER_PATTERN = /^-?\d+$/;

export function isEarningField(value: unknown): value is EarningField {
  return (
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(EARNING_FIELD_BOUNDS, value)
  );
}

export function settingsToDraft(settings: EarningSettings): EarningDraft {
  return {
    qcPerMinute: String(settings.qcPerMinute),
    intervalMinutes: String(settings.intervalMinutes),
    qcPerBit: String(settings.qcPerBit),
    qcPerGiftSub: String(settings.qcPerGiftSub),
    qcPerTicket: String(settings.qcPerTicket),
  };
}

export function isEarningDraftDirty(draft: EarningDraft, saved: EarningSettings | null): boolean {
  if (!saved) return false;
  return EARNING_FIELD_ORDER.some((field) => {
    const raw = draft[field].trim();
    if (INTEGER_PATTERN.test(raw)) {
      const num = Number(raw);
      if (Number.isSafeInteger(num)) {
        return num !== saved[field];
      }
    }
    return raw !== String(saved[field]);
  });
}

export type EarningValidationResult =
  | { ok: true; settings: EarningSettings }
  | {
      ok: false;
      field: EarningField;
      reason: 'notInteger' | 'outOfRange';
      min: number;
      max: number;
    };

/**
 * Validates the string draft against `SQP-008` integer rules and editor bounds.
 * Mirrors Rust's `validate_changes`: when `current` is provided, an unchanged
 * value imported from v1 above an editor max is left intact so other fields
 * remain editable.
 */
export function validateEarningDraft(
  draft: EarningDraft,
  current?: EarningSettings | null,
): EarningValidationResult {
  const parsed: Partial<EarningSettings> = {};

  for (const field of EARNING_FIELD_ORDER) {
    const raw = draft[field].trim();
    const { min, max } = EARNING_FIELD_BOUNDS[field];
    if (!INTEGER_PATTERN.test(raw)) {
      return { ok: false, field, reason: 'notInteger', min, max };
    }
    const num = Number(raw);
    if (!Number.isSafeInteger(num)) {
      return { ok: false, field, reason: 'notInteger', min, max };
    }
    if (current && current[field] === num) {
      parsed[field] = num;
      continue;
    }
    if (num < min || num > max) {
      return { ok: false, field, reason: 'outOfRange', min, max };
    }
    parsed[field] = num;
  }

  return { ok: true, settings: parsed as EarningSettings };
}

export interface MappedEarningError {
  key: string;
  field?: EarningField;
  min?: number;
  max?: number;
}

export function mapEarningSettingsError(err: IpcError): MappedEarningError {
  const details =
    err.details && typeof err.details === 'object'
      ? (err.details as Record<string, unknown>)
      : null;

  if (isEarningField(details?.field)) {
    const field = details.field;
    const fallback = EARNING_FIELD_BOUNDS[field];
    const min = typeof details?.min === 'number' ? details.min : fallback.min;
    const max = typeof details?.max === 'number' ? details.max : fallback.max;
    return {
      key: 'earning.errors.outOfRange',
      field,
      min,
      max,
    };
  }

  switch (err.code) {
    case 'CONFLICT':
      return { key: 'earning.errors.databaseNotReady' };
    case 'INVALID_ARGUMENT':
      return { key: 'earning.errors.invalidArgument' };
    case 'INTERNAL':
      return { key: 'earning.errors.unavailable' };
    default:
      return { key: 'earning.errors.generic' };
  }
}
