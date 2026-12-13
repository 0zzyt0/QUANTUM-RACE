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

describe('desktop branding', () => {
  const desktop = new URL('../../apps/desktop/', import.meta.url);
  const config = readFileSync(new URL('electron-builder.yml', desktop), 'utf8');

  it('uses a transparent RGBA PNG for the window and sidebar', () => {
    const png = readFileSync(new URL('src/renderer/public/quantum-play.png', desktop));
    expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a');
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[25]]).toEqual([512, 512, 6]);
  });

  it('provides Windows icon entries for the app, setup and uninstaller', () => {
    for (const key of ['icon', 'installerIcon', 'uninstallerIcon']) {
      expect(config).toContain(key + ': branding/quantum-play.ico');
    }
    const ico = readFileSync(new URL('branding/quantum-play.ico', desktop));
    expect(ico.readUInt32LE(0)).toBe(0x00010000);
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
      const offset = 6 + i * 16;
      expect(ico[offset]).toBe(ico[offset + 1]);
      const length = ico.readUInt32LE(offset + 8);
      expect(length).toBeGreaterThan(0);
      expect(ico.readUInt32LE(offset + 12) + length).toBeLessThanOrEqual(ico.length);
      return ico[offset] || 256;
    });
    expect(sizes).toEqual(expect.arrayContaining([16, 32, 48, 256]));
  });

  it.each([
    ['installerHeader', 'header', 150, 57],
    ['installerSidebar', 'sidebar', 164, 314],
    ['uninstallerSidebar', 'sidebar', 164, 314],
  ] as const)('supplies a 24-bit uncompressed NSIS bitmap for %s', (key, name, width, height) => {
    const path = 'branding/' + name + '.bmp';
    expect(config).toContain(key + ': ' + path);
    const bmp = readFileSync(new URL(path, desktop));
    expect(bmp.toString('ascii', 0, 2)).toBe('BM');
    expect([bmp.readUInt32LE(18), bmp.readUInt32LE(22)]).toEqual([width, height]);
    expect(bmp.readUInt16LE(28)).toBe(24);
    expect(bmp.readUInt32LE(30)).toBe(0);
  });
});
