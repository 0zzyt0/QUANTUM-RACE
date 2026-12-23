import { invoke } from './core';

export type BackupProfile = 'demo' | 'production';

export interface BackupEntry {
  id: string;
  profile: BackupProfile;
  createdAtMs: number;
  sizeBytes: number;
  sha256: string;
  sha256Short: string;
  verified: boolean;
  verifyError: string | null;
  schemaVersion: number;
  viewers: number;
  totalQc: number;
  totalTickets: number;
  automatic: boolean;
}

export interface PendingRestore {
  backupId: string;
  expectedSha256: string;
  profile: BackupProfile;
  generation: string | null;
  safetyBackupId: string;
  requestedAtMs: number;
}

export interface RestoreReceipt {
  backupId: string;
  safetyBackupId: string;
  profile: BackupProfile;
  appliedAtMs: number;
  succeeded: boolean;
  error: string | null;
}

export interface BackupOverview {
  profile: BackupProfile;
  backupsDirLabel: string;
  snapshots: BackupEntry[];
  pendingRestore: PendingRestore | null;
  lastRestore: RestoreReceipt | null;
}

export interface ExportSummary {
  kind: 'sqlite' | 'json';
  fileName: string;
  sizeBytes: number;
  sha256: string;
  sha256Short: string;
  exportedAtMs: number;
  profile: BackupProfile;
}

export const backupIpc = {
  list: () => invoke<BackupOverview>('backup_list'),
  create: () => invoke<BackupEntry>('backup_create'),
  scheduleRestore: (backupId: string, confirmPhrase: string) =>
    invoke<BackupOverview>('backup_schedule_restore', { backupId, confirmPhrase }),
  cancelRestore: () => invoke<BackupOverview>('backup_cancel_restore'),
  exportSqlite: (backupId?: string) =>
    invoke<ExportSummary | null>('backup_export_sqlite', { backupId: backupId ?? null }),
  exportJson: () => invoke<ExportSummary | null>('backup_export_json'),
  restartApp: () => invoke<void>('backup_restart_app'),
};
