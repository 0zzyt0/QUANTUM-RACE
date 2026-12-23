/** `app_*` commands. Owner: Claude. */
import { invoke, type IpcError } from './core';

export interface AppStatus {
  version: string;
  environment: 'demo' | 'production';
  database: 'opening' | 'ready' | 'error';
  databaseError: IpcError | null;
  appliedMigrations: string[];
}

export type ProfileTask = 'importDemo' | 'importProduction' | 'startEmpty' | 'switch';
export interface ProfileStatus {
  available: boolean;
  demo: boolean;
  production: boolean;
  pending: ProfileTask | null;
}

export const appIpc = {
  profile: (task: ProfileTask | 'status' | 'cancel', english: boolean) =>
    invoke<ProfileStatus>('app_profile', { task, english }),
  getStatus: () => invoke<AppStatus>('app_get_status'),
  /**
   * After `database: 'error'`: try to open the database again. The status goes
   * back to `opening`; keep polling `getStatus()` for the result.
   */
  retryOpen: () => invoke<void>('app_retry_open'),
};
