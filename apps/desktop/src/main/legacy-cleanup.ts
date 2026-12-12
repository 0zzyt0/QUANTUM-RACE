/**
 * Review J4 (QR-048): the withdrawn QR-045 public-repository publisher kept its
 * settings and a sealed GitHub token in the data folder. The feature is gone
 * (ADR-0018) and the owner confirmed no token was ever created, so whatever is
 * left there is removed on startup. Nothing else in the folder is touched, and
 * draws recorded under QR-045 are not converted (they stay as they were).
 */
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const LEGACY = /^public-draws\.(json|key)(\.\d+\.tmp)?$/;

export function removeLegacyPublicDrawsFiles(dataDir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(dataDir);
  } catch {
    return []; // first run: no folder yet
  }
  const removed: string[] = [];
  for (const name of names) {
    if (!LEGACY.test(name)) continue;
    try {
      rmSync(join(dataDir, name), { force: true });
      removed.push(name);
    } catch {
      // Best effort: a locked file is retried on the next start.
    }
  }
  return removed;
}
