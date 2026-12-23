/**
 * Client-side helpers for the viewer list and blacklist (SQP-064). Rust
 * (`suit-economy::directory`) stays authoritative.
 */
import { isIpcError } from '../ipc';

export const VIEWER_PAGE_SIZE = 25;
export const MAX_SEARCH_CHARS = 64;

/** Zero-based page count for `total` rows (at least one page). */
export function pageCount(total: number, size = VIEWER_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / size));
}

/** Clamps a page index into range. */
export function clampPage(page: number, total: number, size = VIEWER_PAGE_SIZE): number {
  return Math.min(Math.max(0, Math.trunc(page)), pageCount(total, size) - 1);
}

/** Trimmed search text, cut to the Rust limit. */
export function normalizeSearch(raw: string): string {
  return Array.from(raw.trim()).slice(0, MAX_SEARCH_CHARS).join('');
}

/** Same rule as Rust `normalize_login`: 1–25 of a-z, 0-9, `_`, without `@`. */
export function normalizeBlockLogin(raw: string): string | null {
  const name = raw.trim().replace(/^@+/, '').toLowerCase();
  return /^[a-z0-9_]{1,25}$/.test(name) ? name : null;
}

const ERROR_KEYS: Record<string, string> = {
  INVALID_ARGUMENT: 'directory.errors.invalid',
  CONFLICT: 'directory.errors.conflict',
  OUT_OF_RANGE: 'directory.errors.full',
  INVALID_STATE_TRANSITION: 'directory.errors.window',
  INTEGRITY_ERROR: 'directory.errors.integrity',
};

/** Maps `economy_*` list/blacklist errors to i18n keys. */
export function directoryErrorKey(err: unknown): { key: string; code?: string } {
  if (isIpcError(err)) {
    return { key: ERROR_KEYS[err.code] ?? 'directory.errors.generic', code: err.code };
  }
  return { key: 'directory.errors.generic' };
}
