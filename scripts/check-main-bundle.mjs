#!/usr/bin/env node
// Fails if the built Electron main/preload still import a workspace package at
// runtime. Workspace packages are TypeScript sources: a packaged app cannot
// load them from node_modules, so they must be bundled (they belong in the
// desktop's devDependencies, never in dependencies). Run after the desktop build.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../apps/desktop/out/', import.meta.url));
const bad = [];
/** Every JS file under a directory, chunks in subfolders included. */
function* jsFiles(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* jsFiles(p);
    else if (/\.(c?js|mjs)$/.test(f)) yield p;
  }
}
for (const dir of ['main', 'preload']) {
  for (const file of jsFiles(join(root, dir))) {
    const text = readFileSync(file, 'utf8');
    const re = /(?:from\s*|require\(\s*|import\(\s*)["'](@quantum-race\/[^"']+)["']/g;
    for (const m of text.matchAll(re)) bad.push(`${file.slice(root.length)}: ${m[1]}`);
  }
}
if (bad.length > 0) {
  console.error('Unbundled workspace imports (the packaged app would crash at start):');
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log('main/preload bundles: no runtime workspace imports');

const icon = readFileSync(join(root, '../src/renderer/public/quantum-play.png'));
if (!icon.equals(readFileSync(join(root, 'renderer/quantum-play.png')))) {
  throw new Error('The desktop build must include the original window and sidebar emblem');
}
