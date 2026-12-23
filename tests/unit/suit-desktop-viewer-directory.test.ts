import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BlockedViewer, ViewerRow } from '../../apps/suit-desktop/src/ipc/economy';
import {
  VIEWER_PAGE_SIZE,
  clampPage,
  directoryErrorKey,
  normalizeBlockLogin,
  normalizeSearch,
  pageCount,
} from '../../apps/suit-desktop/src/components/viewerDirectoryModels';
import es from '../../apps/suit-desktop/src/locales/es.json';
import en from '../../apps/suit-desktop/src/locales/en.json';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

function leafKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => leafKeys(v, prefix ? `${prefix}.${k}` : k));
}

describe('SQP-064 viewer list and blacklist', () => {
  it('declares the fields Rust serializes', () => {
    const row: Record<keyof ViewerRow, true> = {
      userId: true,
      twitchUserId: true,
      login: true,
      displayName: true,
      isFollower: true,
      isSubscriber: true,
      subTier: true,
      quarantined: true,
      blacklisted: true,
      qc: true,
      tickets: true,
    };
    const blocked: Record<keyof BlockedViewer, true> = {
      login: true,
      twitchUserId: true,
      at: true,
    };
    const rust = read('crates/suit-economy/src/directory.rs');
    for (const k of [...Object.keys(row), ...Object.keys(blocked)]) {
      const snake = k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      expect(rust).toContain(`pub ${snake}:`);
    }
  });

  it('pages within the Rust limit', () => {
    expect(VIEWER_PAGE_SIZE).toBeLessThanOrEqual(200);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(25)).toBe(1);
    expect(pageCount(26)).toBe(2);
    expect(clampPage(-1, 100)).toBe(0);
    expect(clampPage(9, 100)).toBe(3);
  });

  it('normalizes search text and logins like Rust', () => {
    expect(normalizeSearch('  pilot  ')).toBe('pilot');
    expect(normalizeSearch('x'.repeat(80))).toHaveLength(64);
    expect(normalizeBlockLogin(' @Pilot_1 ')).toBe('pilot_1');
    for (const bad of ['', '@', 'two words', 'x'.repeat(26), 'ñandú']) {
      expect(normalizeBlockLogin(bad)).toBeNull();
    }
  });

  it('maps backend errors to localized keys', () => {
    const err = (code: string) => ({ code, message: '' });
    expect(directoryErrorKey(err('CONFLICT')).key).toBe('directory.errors.conflict');
    expect(directoryErrorKey(err('OUT_OF_RANGE')).key).toBe('directory.errors.full');
    expect(directoryErrorKey(err('INVALID_ARGUMENT')).key).toBe('directory.errors.invalid');
    expect(directoryErrorKey(err('NOPE')).key).toBe('directory.errors.generic');
    expect(directoryErrorKey(null).key).toBe('directory.errors.generic');
  });

  it('has the same directory keys in Spanish and English', () => {
    const esKeys = leafKeys(es.directory).sort();
    expect(esKeys.length).toBeGreaterThan(20);
    expect(leafKeys(en.directory).sort()).toEqual(esKeys);
    expect(es.home.directory).toBeTruthy();
    expect(en.home.directory).toBeTruthy();
  });

  it('calls registered commands and only writes after confirmation', () => {
    const ipc = read('apps/suit-desktop/src/ipc/economy.ts');
    const lib = read('apps/suit-desktop/src-tauri/src/lib.rs');
    for (const cmd of ['economy_list_viewers', 'economy_get_blacklist', 'economy_set_blocked']) {
      expect(ipc).toContain(`'${cmd}'`);
      expect(lib).toContain(`commands::${cmd},`);
    }
    const panel = read('apps/suit-desktop/src/components/ViewerDirectoryPanel.tsx');
    expect(panel).toContain('<SuitModal');
    expect(panel.match(/setBlocked\(/g)).toHaveLength(1);
    // \s so a CRLF checkout (Windows CI) matches too.
    const write = panel.search(/economyIpc\s*\.setBlocked\(/);
    expect(write).toBeGreaterThan(0);
    expect(panel.indexOf('const confirm')).toBeLessThan(write);
    expect(read('apps/suit-desktop/src/pages/Home.tsx')).toContain('<ViewerDirectoryPanel />');
  });
});
