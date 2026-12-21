import { describe, expect, it } from 'vitest';
import {
  ALERT_SOUND_ACCEPT,
  alertSoundErrorKey,
  formatSoundSize,
  soundFor,
} from '../../apps/suit-desktop/src/components/alertSoundModels';
import { ALERT_KINDS, type AlertSoundsStatus } from '../../apps/suit-desktop/src/ipc';

const status: AlertSoundsStatus = {
  sounds: [{ kind: 'raid', format: 'mp3', bytes: 1_468_006, version: '0123456789abcdef' }],
  maxBytes: 5 * 1024 * 1024,
};

describe('SQP-036 alert sounds panel models', () => {
  it('lists all six kinds and offers only OGG, MP3 and WAV files', () => {
    expect(ALERT_KINDS).toEqual(['follow', 'sub', 'resub', 'gift_sub', 'bits', 'raid']);
    for (const ext of ['.ogg', '.mp3', '.wav']) expect(ALERT_SOUND_ACCEPT).toContain(ext);
    expect(ALERT_SOUND_ACCEPT).not.toContain('flac');
  });

  it('finds the custom sound of a kind, built-in otherwise', () => {
    expect(soundFor(status, 'raid')?.format).toBe('mp3');
    expect(soundFor(status, 'follow')).toBeNull();
    expect(soundFor(null, 'raid')).toBeNull();
  });

  it('formats sizes for people', () => {
    expect(formatSoundSize(300)).toBe('1 KB');
    expect(formatSoundSize(870_400)).toBe('850 KB');
    expect(formatSoundSize(1_468_006)).toBe('1.4 MB');
  });

  it('explains refused files from the Rust error details', () => {
    const refusal = (alertSound: string) => ({
      code: 'INVALID_ARGUMENT',
      message: 'alert sound refused',
      details: { alertSound },
    });
    expect(alertSoundErrorKey(refusal('TOO_LARGE'))).toBe('tooLarge');
    expect(alertSoundErrorKey(refusal('UNSUPPORTED_FORMAT'))).toBe('unsupported');
    expect(alertSoundErrorKey(refusal('UNKNOWN_KIND'))).toBe('failed');
    expect(alertSoundErrorKey(new Error('boom'))).toBe('failed');
  });
});
