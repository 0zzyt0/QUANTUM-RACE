/**
 * Typed IPC to the Rust backend (ADR-0023 §7). The renderer only calls these
 * commands; it never reaches SQL, the file system or the shell.
 */
import { invoke } from '@tauri-apps/api/core';

export interface IpcError {
  code: string;
  message: string;
  details?: unknown;
}

export interface AppStatus {
  version: string;
  environment: 'demo' | 'production';
  database: 'opening' | 'ready' | 'error';
  databaseError: IpcError | null;
  appliedMigrations: string[];
}

export interface GlobalBalances {
  qc: number;
  tickets: number;
  wallets: number;
}

export function isIpcError(e: unknown): e is IpcError {
  return typeof e === 'object' && e !== null && 'code' in e && 'message' in e;
}

export const ipc = {
  appGetStatus: () => invoke<AppStatus>('app_get_status'),
  economyGetGlobalBalances: () => invoke<GlobalBalances>('economy_get_global_balances'),
};
