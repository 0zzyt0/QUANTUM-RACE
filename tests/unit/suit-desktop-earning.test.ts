import { describe, expect, it } from 'vitest';
import type { EarningSettings } from '../../apps/suit-desktop/src/ipc';
import {
  EARNING_FIELD_BOUNDS,
  isEarningDraftDirty,
  mapEarningSettingsError,
  settingsToDraft,
  validateEarningDraft,
} from '../../apps/suit-desktop/src/components/earningHelpers';

const BASE_SETTINGS: EarningSettings = {
  qcPerMinute: 10,
  intervalMinutes: 5,
  qcPerBit: 1,
  qcPerGiftSub: 250,
  qcPerTicket: 1000,
};

describe('SQP-019 QC earning settings helpers', () => {
  it('validates integer bounds matching Rust SQP-008 earning.rs', () => {
    const draft = settingsToDraft(BASE_SETTINGS);
    expect(isEarningDraftDirty(draft, BASE_SETTINGS)).toBe(false);
    // Numerically equivalent integers (e.g. leading zeros) are not treated as dirty.
    expect(isEarningDraftDirty({ ...draft, intervalMinutes: '005' }, BASE_SETTINGS)).toBe(false);
    expect(isEarningDraftDirty({ ...draft, intervalMinutes: '5.5' }, BASE_SETTINGS)).toBe(true);
    expect(validateEarningDraft(draft, BASE_SETTINGS)).toEqual({
      ok: true,
      settings: BASE_SETTINGS,
    });

    // Edge boundary minimums & maximums
    expect(
      validateEarningDraft({
        qcPerMinute: '0',
        intervalMinutes: '1',
        qcPerBit: '0',
        qcPerGiftSub: '0',
        qcPerTicket: '1',
      }),
    ).toEqual({
      ok: true,
      settings: {
        qcPerMinute: 0,
        intervalMinutes: 1,
        qcPerBit: 0,
        qcPerGiftSub: 0,
        qcPerTicket: 1,
      },
    });

    expect(
      validateEarningDraft({
        qcPerMinute: String(EARNING_FIELD_BOUNDS.qcPerMinute.max),
        intervalMinutes: String(EARNING_FIELD_BOUNDS.intervalMinutes.max),
        qcPerBit: String(EARNING_FIELD_BOUNDS.qcPerBit.max),
        qcPerGiftSub: String(EARNING_FIELD_BOUNDS.qcPerGiftSub.max),
        qcPerTicket: String(EARNING_FIELD_BOUNDS.qcPerTicket.max),
      }),
    ).toEqual({
      ok: true,
      settings: {
        qcPerMinute: 100_000,
        intervalMinutes: 60,
        qcPerBit: 1_000,
        qcPerGiftSub: 1_000_000,
        qcPerTicket: 10_000_000,
      },
    });

    // Non-integer and out-of-range rejections
    expect(validateEarningDraft({ ...draft, qcPerBit: '1.5' }, BASE_SETTINGS)).toMatchObject({
      ok: false,
      field: 'qcPerBit',
      reason: 'notInteger',
    });

    expect(validateEarningDraft({ ...draft, intervalMinutes: '0' }, BASE_SETTINGS)).toEqual({
      ok: false,
      field: 'intervalMinutes',
      reason: 'outOfRange',
      min: 1,
      max: 60,
    });

    expect(validateEarningDraft({ ...draft, qcPerTicket: '10000001' }, BASE_SETTINGS)).toEqual({
      ok: false,
      field: 'qcPerTicket',
      reason: 'outOfRange',
      min: 1,
      max: 10_000_000,
    });
  });

  it('mirrors Rust validate_changes by keeping untouched v1-imported values above editor max', () => {
    const v1Imported: EarningSettings = {
      ...BASE_SETTINGS,
      qcPerMinute: 250_000,
    };
    const edited = { ...settingsToDraft(v1Imported), qcPerTicket: '2000' };
    expect(isEarningDraftDirty(edited, v1Imported)).toBe(true);
    expect(validateEarningDraft(edited, v1Imported)).toEqual({
      ok: true,
      settings: { ...v1Imported, qcPerTicket: 2000 },
    });

    // Once the streamer edits the oversized field itself, editor bounds apply.
    const editedOversized = { ...settingsToDraft(v1Imported), qcPerMinute: '250001' };
    expect(validateEarningDraft(editedOversized, v1Imported)).toEqual({
      ok: false,
      field: 'qcPerMinute',
      reason: 'outOfRange',
      min: 0,
      max: 100_000,
    });
  });

  it('maps structured Rust economy_set_earning_settings IpcError details', () => {
    expect(
      mapEarningSettingsError({
        code: 'INVALID_ARGUMENT',
        message: 'qcPerBit out of range',
        details: { field: 'qcPerBit', min: 0, max: 1000 },
      }),
    ).toEqual({
      key: 'earning.errors.outOfRange',
      field: 'qcPerBit',
      min: 0,
      max: 1000,
    });

    expect(
      mapEarningSettingsError({
        code: 'CONFLICT',
        message: 'database is not open yet',
      }),
    ).toEqual({ key: 'earning.errors.databaseNotReady' });

    expect(
      mapEarningSettingsError({
        code: 'INVALID_ARGUMENT',
        message: 'invalid',
      }),
    ).toEqual({ key: 'earning.errors.invalidArgument' });

    expect(
      mapEarningSettingsError({
        code: 'INTERNAL',
        message: 'sqlite error',
      }),
    ).toEqual({ key: 'earning.errors.unavailable' });

    expect(
      mapEarningSettingsError({
        code: 'UNKNOWN',
        message: 'oops',
      }),
    ).toEqual({ key: 'earning.errors.generic' });
  });
});
