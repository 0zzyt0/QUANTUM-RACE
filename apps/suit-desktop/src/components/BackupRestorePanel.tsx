import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArchiveRestore,
  Check,
  DatabaseBackup,
  Download,
  FileJson,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { EmptyState, StatusBadge, SuitButton, SuitModal } from '@quantum-race/suit-ui';
import {
  backupIpc,
  type AppStatus,
  type BackupEntry,
  type BackupOverview,
  type ExportSummary,
} from '../ipc';
import {
  checkRestoreEligibility,
  isRestoreConfirmationPhraseValid,
  type BackupProfile,
} from './settingsModulesModels';

interface Props {
  appStatus: AppStatus | null;
}

function formatBytesKb(bytes: number): string {
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb.toLocaleString()} KB`;
}

function formatTimestamp(ms: number, lang: string): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  try {
    return new Date(ms).toLocaleString(lang === 'en' ? 'en-GB' : 'es-ES', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  } catch {
    return '—';
  }
}

/**
 * Real Backup, Restore & Export console (`BKP-05`, SQP-066).
 *
 * Connected directly to Rust `suit_import::backup` via typed Tauri IPC:
 * - Zero invented snapshots or rehearsal state.
 * - Live SHA-256 verification on every read.
 * - Fail-closed restore with automatic pre-restore safety backup and offline
 *   swap on clean restart without ever modifying the source backup file.
 * - Native save-dialog exports (`.sqlite` verified snapshot and secret-free `.json`).
 */
export function BackupRestorePanel({ appStatus }: Props) {
  const { t, i18n } = useTranslation();
  const activeProfile: BackupProfile =
    appStatus?.environment === 'production' ? 'production' : 'demo';
  const dbReady = appStatus?.database === 'ready';

  const [overview, setOverview] = useState<BackupOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<
    null | 'create' | 'restore' | 'cancel' | 'export_sqlite' | 'export_json' | 'restart'
  >(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<ExportSummary | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null);
  const [confirmPhrase, setConfirmPhrase] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await backupIpc.list();
      setOverview(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('settingsModules.backup.errors.loadFailed'),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (dbReady) {
      void refresh();
    }
  }, [dbReady, activeProfile, refresh]);

  const handleCreate = async () => {
    setBusyAction('create');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const created = await backupIpc.create();
      setNoticeMsg(
        t('settingsModules.backup.createdOk', {
          id: created.id,
          sha: created.sha256Short,
        }),
      );
      await refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('settingsModules.backup.errors.createFailed'),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestRestore = (snap: BackupEntry) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    const check = checkRestoreEligibility(
      {
        id: snap.id,
        createdAtLabel: '',
        profile: snap.profile,
        sizeKb: Math.round(snap.sizeBytes / 1024),
        sha256Short: snap.sha256Short,
        verified: snap.verified,
        schemaVersion: snap.schemaVersion,
      },
      activeProfile,
    );
    if (!check.allowed) {
      setErrorMsg(t(check.reasonKey));
      return;
    }
    setConfirmPhrase('');
    setRestoreTarget(snap);
  };

  const handleConfirmRestore = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!restoreTarget || !isRestoreConfirmationPhraseValid(confirmPhrase)) return;
    setBusyAction('restore');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const updated = await backupIpc.scheduleRestore(restoreTarget.id, confirmPhrase);
      setOverview(updated);
      setNoticeMsg(
        t('settingsModules.backup.restoreScheduledOk', {
          id: restoreTarget.id,
          safetyId: updated.pendingRestore?.safetyBackupId ?? '—',
        }),
      );
      setRestoreTarget(null);
      setConfirmPhrase('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('settingsModules.backup.errors.restoreFailed'),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelRestore = async () => {
    setBusyAction('cancel');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const updated = await backupIpc.cancelRestore();
      setOverview(updated);
      setNoticeMsg(t('settingsModules.backup.restoreCancelled'));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('settingsModules.backup.errors.restoreFailed'),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestartApply = async () => {
    setBusyAction('restart');
    setErrorMsg(null);
    try {
      await backupIpc.restartApp();
    } catch (err) {
      setBusyAction(null);
      setErrorMsg(
        err instanceof Error ? err.message : t('settingsModules.backup.errors.restoreFailed'),
      );
    }
  };

  const handleExportSqlite = async (backupId?: string) => {
    setBusyAction('export_sqlite');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const summary = await backupIpc.exportSqlite(backupId);
      if (summary) {
        setLastExport(summary);
        setNoticeMsg(
          t('settingsModules.backup.exportOk', {
            file: summary.fileName,
            sha: summary.sha256Short,
          }),
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('settingsModules.backup.errors.exportFailed'),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportJson = async () => {
    setBusyAction('export_json');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const summary = await backupIpc.exportJson();
      if (summary) {
        setLastExport(summary);
        setNoticeMsg(
          t('settingsModules.backup.exportOk', {
            file: summary.fileName,
            sha: summary.sha256Short,
          }),
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('settingsModules.backup.errors.exportFailed'),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const snapshots = overview?.snapshots ?? [];
  const pending = overview?.pendingRestore ?? null;
  const lastRestore = overview?.lastRestore ?? null;
  const isBusy = loading || busyAction !== null;

  return (
    <div className="suit-settings-mod">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <ShieldCheck size={16} aria-hidden />
          <span>
            {t('settingsModules.backup.profileSafetyHint', {
              profile: t(`app.${activeProfile}`),
            })}
          </span>
        </div>
        <div className="suit-comms-badges">
          <StatusBadge status={activeProfile}>{t(`app.${activeProfile}`)}</StatusBadge>
          <StatusBadge
            status={pending ? 'standby' : snapshots.length > 0 ? 'online' : 'offline'}
            showLed
            pulse={busyAction !== null || pending !== null}
          >
            {pending
              ? t('settingsModules.backup.pendingBadge')
              : t('settingsModules.backup.countBadge', { count: snapshots.length })}
          </StatusBadge>
        </div>
      </div>

      {!dbReady && (
        <div className="suit-inline-alert is-warn" role="status">
          <AlertTriangle size={15} aria-hidden />
          <span>{t('settingsModules.backup.dbNotReady')}</span>
        </div>
      )}

      {pending && (
        <div className="suit-inline-alert is-warn" role="alert">
          <ShieldAlert size={16} aria-hidden />
          <div style={{ flex: 1 }}>
            <p style={{ margin: 0 }}>
              {t('settingsModules.backup.pendingBanner', {
                id: pending.backupId,
                safetyId: pending.safetyBackupId,
              })}
            </p>
            <div className="suit-earning-actions" style={{ marginTop: 8 }}>
              <SuitButton
                variant="danger"
                disabled={isBusy}
                onClick={() => void handleRestartApply()}
              >
                <RotateCcw size={14} aria-hidden />
                {t('settingsModules.backup.restartAndApply')}
              </SuitButton>
              <SuitButton disabled={isBusy} onClick={() => void handleCancelRestore()}>
                <X size={14} aria-hidden />
                {t('settingsModules.backup.cancelPending')}
              </SuitButton>
            </div>
          </div>
        </div>
      )}

      {lastRestore && !pending && (
        <div
          className={`suit-inline-alert ${lastRestore.succeeded ? 'is-ok' : 'is-error'}`}
          role="status"
        >
          {lastRestore.succeeded ? (
            <Check size={15} aria-hidden />
          ) : (
            <AlertTriangle size={15} aria-hidden />
          )}
          <span>
            {lastRestore.succeeded
              ? t('settingsModules.backup.lastRestoreOk', {
                  id: lastRestore.backupId,
                  safetyId: lastRestore.safetyBackupId,
                })
              : t('settingsModules.backup.lastRestoreFailed', {
                  id: lastRestore.backupId,
                  reason: lastRestore.error ?? '—',
                })}
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div className="suit-inline-alert is-ok" role="status">
          <Check size={15} aria-hidden />
          <span>{noticeMsg}</span>
        </div>
      )}

      <div className="suit-earning-actions">
        <SuitButton
          variant="primary"
          disabled={!dbReady || isBusy}
          onClick={() => void handleCreate()}
        >
          <HardDriveDownload size={14} aria-hidden />
          {busyAction === 'create'
            ? t('settingsModules.backup.scenarios.creating')
            : t('settingsModules.backup.createAction')}
        </SuitButton>
        <SuitButton disabled={!dbReady || isBusy} onClick={() => void handleExportSqlite()}>
          <Download size={14} aria-hidden />
          {t('settingsModules.backup.exportSqliteAction')}
        </SuitButton>
        <SuitButton disabled={!dbReady || isBusy} onClick={() => void handleExportJson()}>
          <FileJson size={14} aria-hidden />
          {t('settingsModules.backup.exportJsonAction')}
        </SuitButton>
        <SuitButton disabled={!dbReady || isBusy} onClick={() => void refresh()}>
          <RefreshCw size={14} aria-hidden />
          {t('earning.refresh')}
        </SuitButton>
      </div>

      {lastExport && (
        <p className="suit-panel-desc suit-num" style={{ margin: 0 }}>
          {t('settingsModules.backup.lastExportMeta', {
            file: lastExport.fileName,
            size: formatBytesKb(lastExport.sizeBytes),
            sha: lastExport.sha256Short,
          })}
        </p>
      )}

      {snapshots.length === 0 ? (
        <EmptyState
          icon={DatabaseBackup}
          title={t('settingsModules.backup.emptyTitle')}
          description={t('settingsModules.backup.emptyDesc')}
        />
      ) : (
        <div className="suit-backup-list">
          {snapshots.map((snap) => {
            const eligibility = checkRestoreEligibility(
              {
                id: snap.id,
                createdAtLabel: '',
                profile: snap.profile,
                sizeKb: Math.round(snap.sizeBytes / 1024),
                sha256Short: snap.sha256Short,
                verified: snap.verified,
                schemaVersion: snap.schemaVersion,
              },
              activeProfile,
            );
            return (
              <div key={snap.id} className="suit-obs-row">
                <div className="suit-obs-row-head">
                  <div className="suit-obs-row-title">
                    <p className="suit-title suit-num">{snap.id}</p>
                    <StatusBadge status={snap.profile}>{t(`app.${snap.profile}`)}</StatusBadge>
                    {snap.automatic && (
                      <StatusBadge status="info">
                        {t('settingsModules.backup.autoSafetyBadge')}
                      </StatusBadge>
                    )}
                    <StatusBadge status={snap.verified ? 'online' : 'error'}>
                      {t(
                        snap.verified
                          ? 'settingsModules.backup.checksumOk'
                          : 'settingsModules.backup.checksumBad',
                      )}
                    </StatusBadge>
                  </div>
                  <div className="suit-obs-row-actions">
                    <SuitButton
                      disabled={!dbReady || isBusy || !snap.verified}
                      onClick={() => void handleExportSqlite(snap.id)}
                    >
                      <Download size={14} aria-hidden />
                      {t('settingsModules.backup.exportOneAction')}
                    </SuitButton>
                    <SuitButton
                      variant={eligibility.allowed ? 'danger' : 'default'}
                      disabled={!dbReady || isBusy}
                      onClick={() => handleRequestRestore(snap)}
                    >
                      <ArchiveRestore size={14} aria-hidden />
                      {t('settingsModules.backup.restoreAction')}
                    </SuitButton>
                  </div>
                </div>
                <div className="suit-backup-meta suit-num">
                  <span>{formatTimestamp(snap.createdAtMs, i18n.language)}</span>
                  <span>{formatBytesKb(snap.sizeBytes)}</span>
                  <span>SHA-256: {snap.sha256Short}</span>
                  <span>v{snap.schemaVersion}</span>
                  <span>
                    {snap.viewers} {t('settingsModules.backup.viewersUnit')} · {snap.totalQc} QC ·{' '}
                    {snap.totalTickets} T
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SuitModal
        open={restoreTarget !== null}
        title={t('settingsModules.backup.restoreModalTitle')}
        code="BKP-RESTORE"
        tone="crimson"
        onClose={() => setRestoreTarget(null)}
        footer={
          <>
            <SuitButton onClick={() => setRestoreTarget(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              onClick={() => void handleConfirmRestore()}
              disabled={isBusy || !isRestoreConfirmationPhraseValid(confirmPhrase)}
            >
              <ArchiveRestore size={14} aria-hidden />
              {t('settingsModules.backup.confirmRestore')}
            </SuitButton>
          </>
        }
      >
        {restoreTarget && (
          <form
            className="suit-modal-form"
            onSubmit={(e) => void handleConfirmRestore(e)}
            noValidate
          >
            <p className="suit-modal-lead">
              {t('settingsModules.backup.restoreModalRealDesc', {
                id: restoreTarget.id,
                profile: t(`app.${restoreTarget.profile}`),
                sha: restoreTarget.sha256Short,
              })}
            </p>
            <label className="suit-field">
              <span className="suit-field-label">
                {t('settingsModules.backup.confirmPhraseLabel')}
              </span>
              <input
                type="text"
                className="suit-input suit-num suit-input-plain"
                value={confirmPhrase}
                onChange={(e) => setConfirmPhrase(e.target.value)}
                placeholder={t('settingsModules.backup.confirmPhrasePlaceholder')}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          </form>
        )}
      </SuitModal>
    </div>
  );
}
