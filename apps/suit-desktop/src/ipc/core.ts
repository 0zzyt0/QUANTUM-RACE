/**
 * Shared IPC plumbing (ADR-0023 §7). The renderer only calls typed Rust
 * commands; it never reaches SQL, the file system or the shell.
 * Owner: Claude. Domain files in this folder belong to their backend owner.
 */
export { invoke } from '@tauri-apps/api/core';

/** Serialized `suit_core::Error`. */
export interface IpcError {
  code: string;
  message: string;
  details?: unknown;
}

export function isIpcError(e: unknown): e is IpcError {
  return typeof e === 'object' && e !== null && 'code' in e && 'message' in e;
}
