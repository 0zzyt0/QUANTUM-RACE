import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..');

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [ck, cv] of flattenKeys(v as Record<string, unknown>, key)) {
        out.set(ck, cv);
      }
    } else {
      out.set(key, String(v ?? ''));
    }
  }
  return out;
}

describe('SQP-010 SUIT desktop locales & v1 isolation', () => {
  it('keeps apps/suit-desktop es.json and en.json in strict 1:1 key parity', () => {
    const esRaw = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-desktop/src/locales/es.json'), 'utf8'),
    ) as Record<string, unknown>;
    const enRaw = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-desktop/src/locales/en.json'), 'utf8'),
    ) as Record<string, unknown>;

    const es = flattenKeys(esRaw);
    const en = flattenKeys(enRaw);

    expect([...es.keys()].sort()).toEqual([...en.keys()].sort());
    for (const [key, val] of es) {
      expect(val.trim().length, `empty es key ${key}`).toBeGreaterThan(0);
    }
    for (const [key, val] of en) {
      expect(val.trim().length, `empty en key ${key}`).toBeGreaterThan(0);
    }
  });

  it('keeps SUIT UI isolated from v1 @quantum-race/ui (ADR-0023 §1)', () => {
    const desktopPkg = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-desktop/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    const suitUiPkg = JSON.parse(
      readFileSync(resolve(ROOT, 'packages/suit-ui/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

    expect(desktopPkg.dependencies?.['@quantum-race/suit-ui']).toBe('workspace:*');
    expect(desktopPkg.dependencies?.['@quantum-race/ui']).toBeUndefined();
    expect(suitUiPkg.dependencies?.['@quantum-race/ui']).toBeUndefined();
    expect(suitUiPkg.devDependencies?.['@quantum-race/ui']).toBeUndefined();
  });
});
