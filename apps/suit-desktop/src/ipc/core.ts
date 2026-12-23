/**
 * Shared IPC plumbing (ADR-0023 §7). The renderer only calls typed Rust
 * commands; it never reaches SQL, the file system or the shell.
 * Owner: Claude. Domain files in this folder belong to their backend owner.
 */
import { invoke as tauriInvoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core';

/** Serialized `suit_core::Error`. */
export interface IpcError {
  code: string;
  message: string;
  details?: unknown;
}

export function isIpcError(e: unknown): e is IpcError {
  return typeof e === 'object' && e !== null && 'code' in e && 'message' in e;
}

/** The command the diagnostic log receives renderer reports on (SQP-072). */
export const DIAG_REPORT_COMMAND = 'diag_report_ui';

/**
 * Sends a failed IPC call to the diagnostic log: the command name and the
 * error code and message only, never the arguments (they can hold a webhook
 * URL or other secrets). Fire-and-forget: it never throws or delays the UI.
 */
export function reportIpcFailure(command: string, error: unknown): void {
  if (command === DIAG_REPORT_COMMAND) return;
  const message = isIpcError(error)
    ? error.message
    : error instanceof Error
      ? error.message
      : String(error);
  const code = isIpcError(error) ? error.code : null;
  void tauriInvoke(DIAG_REPORT_COMMAND, {
    report: { kind: 'ipc', command, code, message: message.slice(0, 1000) },
  }).catch(() => undefined);
}

/** Tauri `invoke`, with failures recorded in the diagnostic log (SQP-072). */
export async function invoke<T>(
  cmd: string,
  args?: InvokeArgs,
  options?: InvokeOptions,
): Promise<T> {
  try {
    return await tauriInvoke<T>(cmd, args, options);
  } catch (error) {
    reportIpcFailure(cmd, error);
    throw error;
  }
}
