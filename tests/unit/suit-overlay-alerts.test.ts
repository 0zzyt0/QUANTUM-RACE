import { describe, expect, it } from 'vitest';
import {
  ALERT_SOUNDS,
  alertMasterGain,
  alertSoundLength,
  customAlertSoundUrl,
  customAlertVolume,
  shouldPlayAlertSound,
} from '../../apps/suit-overlay/src/alertSoundData';
import { DEFAULT_ALERT_VOLUME, readOverlayParams } from '../../apps/suit-overlay/src/params';
import type { AlertKind } from '../../apps/suit-overlay/src/protocol';

const KINDS: AlertKind[] = ['follow', 'sub', 'resub', 'gift_sub', 'bits', 'raid'];

describe('SQP-036 per-type alert sounds', () => {
  it('gives every alert kind its own short, distinct sound', () => {
    expect(Object.keys(ALERT_SOUNDS).sort()).toEqual([...KINDS].sort());
    const signatures = KINDS.map((k) => JSON.stringify(ALERT_SOUNDS[k]));
    expect(new Set(signatures).size).toBe(KINDS.length);
    for (const k of KINDS) {
      const len = alertSoundLength(ALERT_SOUNDS[k]);
      expect(len, k).toBeGreaterThan(0.3);
      expect(len, k).toBeLessThanOrEqual(1.5);
      for (const p of [...ALERT_SOUNDS[k].tones, ...(ALERT_SOUNDS[k].noise ?? [])]) {
        expect(p.gain, k).toBeGreaterThan(0);
        expect(p.gain, k).toBeLessThanOrEqual(1);
      }
    }
  });

  it('maps the 0-100 volume to a gain that never clips', () => {
    expect(alertMasterGain(0)).toBe(0);
    expect(alertMasterGain(-5)).toBe(0);
    expect(alertMasterGain(100)).toBe(0.5);
    expect(alertMasterGain(500)).toBe(0.5);
    expect(alertMasterGain(40)).toBeCloseTo(0.08);
  });

  it('reads volume and sound from the OBS URL, prudent by default', () => {
    const base = readOverlayParams({ pathname: '/overlay/alerts', search: '?token=t' });
    expect(base.volume).toBe(DEFAULT_ALERT_VOLUME);
    expect(DEFAULT_ALERT_VOLUME).toBe(40);
    expect(base.sound).toBe(false);
    const loud = readOverlayParams({ pathname: '/overlay/alerts', search: '?volume=250&sound=1' });
    expect(loud.volume).toBe(100);
    expect(loud.sound).toBe(true);
    expect(readOverlayParams({ pathname: '/overlay/alerts', search: '?volume=abc' }).volume).toBe(
      40,
    );
  });

  it('plays on live pages, mutes at 0, and keeps the demo preview silent unless asked', () => {
    expect(shouldPlayAlertSound({ demo: false, sound: false, volume: 40 })).toBe(true);
    expect(shouldPlayAlertSound({ demo: false, sound: false, volume: 0 })).toBe(false);
    expect(shouldPlayAlertSound({ demo: true, sound: false, volume: 40 })).toBe(false);
    expect(shouldPlayAlertSound({ demo: true, sound: true, volume: 40 })).toBe(true);
  });
});

describe('SQP-036 custom alert sound files', () => {
  it('asks the app for the file with the alerts key and the file version', () => {
    expect(customAlertSoundUrl('gift_sub', 'k&y=1', '0123456789abcdef')).toBe(
      '/alert-sounds/gift_sub?token=k%26y%3D1&v=0123456789abcdef',
    );
  });

  it('plays custom files on the same volume curve, muted at 0', () => {
    expect(customAlertVolume(0)).toBe(0);
    expect(customAlertVolume(100)).toBe(1);
    expect(customAlertVolume(150)).toBe(1);
    expect(customAlertVolume(40)).toBeCloseTo(0.16);
  });
});
