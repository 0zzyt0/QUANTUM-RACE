/** QR-048 review J4: leftovers of the withdrawn QR-045 publisher are removed on startup. */
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeLegacyPublicDrawsFiles } from '../../apps/desktop/src/main/legacy-cleanup';

describe('legacy public-draws cleanup', () => {
  it('removes only the QR-045 settings, sealed token and temporary files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr-j4-'));
    for (const f of [
      'public-draws.json',
      'public-draws.key',
      'public-draws.json.1234.tmp',
      'quantum-race.sqlite',
      'mode.json',
      'public-draws.json.bak',
    ]) {
      writeFileSync(join(dir, f), 'x');
    }
    expect(removeLegacyPublicDrawsFiles(dir).sort()).toEqual([
      'public-draws.json',
      'public-draws.json.1234.tmp',
      'public-draws.key',
    ]);
    expect(readdirSync(dir).sort()).toEqual([
      'mode.json',
      'public-draws.json.bak',
      'quantum-race.sqlite',
    ]);
    expect(removeLegacyPublicDrawsFiles(dir)).toEqual([]);
    expect(removeLegacyPublicDrawsFiles(join(dir, 'missing'))).toEqual([]);
  });
});
