/** `app_*` commands. Owner: Claude. */
import { invoke, type IpcError } from './core';

export interface AppStatus {
  version: string;
  environment: 'demo' | 'production';
  database: 'opening' | 'ready' | 'error';
  databaseError: IpcError | null;
  appliedMigrations: string[];
}

export const appIpc = {
  getStatus: () => invoke<AppStatus>('app_get_status'),
};
