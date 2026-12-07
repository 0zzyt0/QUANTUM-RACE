#!/usr/bin/env node
// Fails if the built Electron main/preload still import a workspace package at
// runtime. Workspace packages are TypeScript sources: a packaged app cannot
// load them from node_modules, so they must be bundled (they belong in the
// desktop's devDependencies, never in dependencies). Run after the desktop build.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../apps/desktop/out/', import.meta.url));
const bad = [];
for (const dir of ['main', 'preload']) {
  for (const f of readdirSync(join(root, dir))) {
    if (!/\.(c?js|mjs)$/.test(f)) continue;
    const text = readFileSync(join(root, dir, f), 'utf8');
    const re = /(?:from\s*|require\(\s*|import\(\s*)["'](@quantum-race\/[^"']+)["']/g;
    for (const m of text.matchAll(re)) bad.push(`${dir}/${f}: ${m[1]}`);
  }
}
if (bad.length > 0) {
  console.error('Unbundled workspace imports (the packaged app would crash at start):');
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log('main/preload bundles: no runtime workspace imports');
