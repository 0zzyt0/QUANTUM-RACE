import { describe, expect, it } from 'vitest';
import es from '../../locales/es.json';
import en from '../../locales/en.json';

function keys(obj: unknown, prefix = ''): string[] {
  if (obj === null || typeof obj !== 'object') return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
    keys(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe('localization', () => {
  it('Spanish and English define exactly the same keys', () => {
    expect(keys(es).sort()).toEqual(keys(en).sort());
  });

  it('every interpolation variable exists in both languages', () => {
    const vars = (s: string) => [...s.matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort();
    const flat = (o: unknown, p = ''): Array<[string, string]> =>
      typeof o === 'string'
        ? [[p, o]]
        : Object.entries(o as object).flatMap(([k, v]) => flat(v, p ? `${p}.${k}` : k));
    const enMap = new Map(flat(en));
    for (const [k, v] of flat(es)) expect(vars(v), k).toEqual(vars(enMap.get(k) ?? ''));
  });
});
