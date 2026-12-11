/**
 * Packaging guard: workspace packages are TypeScript sources and must be
 * bundled into the Electron main process. electron-vite externalizes every
 * runtime `dependency`, so a workspace package listed there would be loaded
 * from node_modules as raw TypeScript and crash the installed app at start
 * (this happened with @quantum-race/chat-commands; caught 2026-12-07).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('desktop packaging', () => {
  it('lists no workspace package as a runtime dependency', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../../apps/desktop/package.json', import.meta.url), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    const runtime = Object.keys(pkg.dependencies ?? {}).filter((d) =>
      d.startsWith('@quantum-race/'),
    );
    expect(runtime).toEqual([]);
  });
});
