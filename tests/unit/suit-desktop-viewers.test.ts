import { describe, expect, it } from 'vitest';
import {
  MAX_AUDIT_REASON_LEN,
  mapEconomyError,
  normalizeViewerLogin,
  validateQuarantineReason,
} from '../../apps/suit-desktop/src/components/viewerHelpers';

describe('SQP-013 viewer login & quarantine audit helpers', () => {
  it('normalizes Twitch login input cleanly', () => {
    expect(normalizeViewerLogin('  @Pilot_One  ')).toBe('pilot_one');
    expect(normalizeViewerLogin('@@0ZZYT0')).toBe('0zzyt0');
    expect(normalizeViewerLogin('   ')).toBe('');
  });

  it('enforces audit reason bounds matching Rust AUDIT_REASON_REQUIRED', () => {
    expect(validateQuarantineReason('')).toEqual({
      ok: false,
      errorKey: 'viewers.errors.reasonTooShort',
    });
    expect(validateQuarantineReason('  ab  ')).toEqual({
      ok: false,
      errorKey: 'viewers.errors.reasonTooShort',
    });
    expect(validateQuarantineReason('a'.repeat(MAX_AUDIT_REASON_LEN + 1))).toEqual({
      ok: false,
      errorKey: 'viewers.errors.reasonTooLong',
    });
    expect(validateQuarantineReason('  Suspected bot activity  ')).toEqual({
      ok: true,
      trimmed: 'Suspected bot activity',
    });
  });

  it('maps Rust IpcError codes from economy_* commands to localized keys', () => {
    expect(mapEconomyError({ code: 'AUDIT_REASON_REQUIRED', message: 'too short' })).toEqual({
      key: 'viewers.errors.reasonTooShort',
      code: 'AUDIT_REASON_REQUIRED',
      detail: 'too short',
    });
    expect(mapEconomyError({ code: 'NOT_FOUND', message: 'missing' }).key).toBe(
      'viewers.errors.notFound',
    );
    expect(mapEconomyError({ code: 'INVALID_STATE_TRANSITION', message: 'already' }).key).toBe(
      'viewers.errors.alreadyInState',
    );
    expect(mapEconomyError({ code: 'UNKNOWN_FUTURE_CODE', message: 'oops' })).toEqual({
      key: 'viewers.errors.generic',
      code: 'UNKNOWN_FUTURE_CODE',
      detail: 'oops',
    });
    expect(mapEconomyError(new Error('network'))).toEqual({
      key: 'viewers.errors.generic',
    });
  });
});
