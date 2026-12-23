import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EarningControls } from '../../apps/suit-desktop/src/ipc/economy';
import {
  EARNING_SWITCHES,
  earningSwitchErrorKey,
} from '../../apps/suit-desktop/src/components/earningSwitchModels';
import es from '../../apps/suit-desktop/src/locales/es.json';
import en from '../../apps/suit-desktop/src/locales/en.json';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

function leafKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => leafKeys(v, prefix ? `${prefix}.${k}` : k));
}

describe('SQP-061 earning switches', () => {
  it('lists both switches, QC first, matching the Rust EarningControls keys', () => {
    const keys: Record<keyof EarningControls, true> = { qc: true, tickets: true };
    expect([...EARNING_SWITCHES]).toEqual(['qc', 'tickets']);
    expect(Object.keys(keys).sort()).toEqual([...EARNING_SWITCHES].sort());
  });

  it('maps backend error codes to localized keys', () => {
    expect(earningSwitchErrorKey('INVALID_ARGUMENT', 'save')).toBe('earningSwitch.errors.clock');
    expect(earningSwitchErrorKey('INVALID_STATE_TRANSITION', 'save')).toBe(
      'earningSwitch.errors.window',
    );
    expect(earningSwitchErrorKey('CONFLICT', 'load')).toBe('earning.errors.databaseNotReady');
    expect(earningSwitchErrorKey('INTEGRITY_ERROR', 'load')).toBe('earningSwitch.errors.integrity');
    expect(earningSwitchErrorKey(undefined, 'load')).toBe('earningSwitch.errors.load');
    expect(earningSwitchErrorKey('IPC_ERROR', 'save')).toBe('earningSwitch.errors.save');
  });

  it('has the same earningSwitch keys in Spanish and English', () => {
    const esKeys = leafKeys(es.earningSwitch).sort();
    expect(esKeys.length).toBeGreaterThan(10);
    expect(leafKeys(en.earningSwitch).sort()).toEqual(esKeys);
  });

  it('calls registered Tauri commands and renders in Settings', () => {
    const ipc = read('apps/suit-desktop/src/ipc/economy.ts');
    const lib = read('apps/suit-desktop/src-tauri/src/lib.rs');
    for (const cmd of ['economy_get_earning_controls', 'economy_set_earning_control']) {
      expect(ipc).toContain(`'${cmd}'`);
      expect(lib).toContain(`commands::${cmd},`);
    }
    expect(read('apps/suit-desktop/src/pages/SettingsPage.tsx')).toContain(
      '<EarningSwitchPanel appStatus={status} />',
    );
  });

  it('only changes a switch after a confirmation dialog', () => {
    const panel = read('apps/suit-desktop/src/components/EarningSwitchPanel.tsx');
    expect(panel).toContain('<SuitModal');
    // The button only opens the dialog; the IPC write lives in confirm().
    expect(panel.match(/setEarningControl\(/g)).toHaveLength(1);
    expect(panel.indexOf('const confirm')).toBeLessThan(panel.indexOf('setEarningControl('));
  });
});
