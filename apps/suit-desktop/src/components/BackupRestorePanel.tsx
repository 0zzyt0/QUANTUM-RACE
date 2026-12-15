import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArchiveRestore,
  Check,
  DatabaseBackup,
  HardDriveDownload,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { EmptyState, StatusBadge, SuitButton, SuitModal } from '@quantum-race/suit-ui';
import type { AppStatus } from '../ipc';
import {
  backupBadgeKind,
  checkRestoreEligibility,
  createBackupPreviewState,
  isRestoreConfirmationPhraseValid,
  type BackupProfile,
  type BackupScenarioId,
  type BackupSnapshotSummary,
} from './settingsModulesModels';

interface Props {
  appStatus: AppStatus | null;
}

const SCENARIOS: readonly BackupScenarioId[] = ['empty', 'ready', 'creating', 'verifying', 'error'];

/**
 * Backup & Restore operator console (`BKP-05`, SQP-022).
 *
 * Strictly rehearsal/preview UX: never modifies SQLite, never runs destructive
 * restores or production migrations. Enforces profile isolation, verified
 * checksum gating, and an explicit confirmation phrase modal.
 */
export function BackupRestorePanel({ appStatus }: Props) {
  const { t } = useTranslation();
  const activeProfile: BackupProfile =
    appStatus?.environment === 'production' ? 'production' : 'demo';

  const [scenario, setScenario] = useState<BackupScenarioId>('ready');
  const [restoreTarget, setRestoreTarget] = useState<BackupSnapshotSummary | null>(null);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [restoreFeedbackKey, setRestoreFeedbackKey] = useState<string | null>(null);
  const [restoreSimulatedId, setRestoreSimulatedId] = useState<string | null>(null);

  const state = useMemo(
    () => createBackupPreviewState(scenario, activeProfile),
    [scenario, activeProfile],
  );

  const handleRequestRestore = (snap: BackupSnapshotSummary) => {
    setRestoreSimulatedId(null);
    const check = checkRestoreEligibility(snap, activeProfile);
    if (!check.allowed) {
      setRestoreFeedbackKey(check.reasonKey);
      return;
    }
    setRestoreFeedbackKey(null);
    setConfirmPhrase('');
    setRestoreTarget(snap);
  };

  const handleConfirmRestore = (e?: FormEvent) => {
    e?.preventDefault();
    if (!restoreTarget || !isRestoreConfirmationPhraseValid(confirmPhrase)) return;
    setRestoreSimulatedId(restoreTarget.id);
    setRestoreTarget(null);
    setConfirmPhrase('');
  };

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
          <StatusBadge status="info">{t('settingsModules.previewBadge')}</StatusBadge>
          <StatusBadge
            status={backupBadgeKind(state.status)}
            showLed
            pulse={state.status === 'creating' || state.status === 'verifying'}
          >
            {t(`settingsModules.backup.scenarios.${state.status}`)}
          </StatusBadge>
        </div>
      </div>

      <div
        className="suit-settings-mod-scenarios"
        role="group"
        aria-label={t('settingsModules.scenarios')}
      >
        {SCENARIOS.map((id) => (
          <SuitButton
            key={id}
            active={scenario === id}
            onClick={() => {
              setScenario(id);
              setRestoreFeedbackKey(null);
              setRestoreSimulatedId(null);
            }}
          >
            {t(`settingsModules.backup.scenarios.${id}`)}
          </SuitButton>
        ))}
      </div>

      {state.errorKey && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{t(state.errorKey)}</span>
        </div>
      )}

      {restoreFeedbackKey && (
        <div className="suit-inline-alert is-warn" role="alert">
          <ShieldAlert size={15} aria-hidden />
          <span>{t(restoreFeedbackKey)}</span>
        </div>
      )}

      {restoreSimulatedId && (
        <div className="suit-inline-alert is-ok" role="status">
          <Check size={15} aria-hidden />
          <span>
            {t('settingsModules.backup.restorePreviewConfirmed', { id: restoreSimulatedId })}
          </span>
        </div>
      )}

      {state.snapshots.length === 0 ? (
        <EmptyState
          icon={DatabaseBackup}
          title={t('settingsModules.backup.emptyTitle')}
          description={t('settingsModules.backup.emptyDesc')}
        />
      ) : (
        <div className="suit-backup-list">
          {state.snapshots.map((snap) => {
            const eligibility = checkRestoreEligibility(snap, activeProfile);
            return (
              <div key={snap.id} className="suit-obs-row">
                <div className="suit-obs-row-head">
                  <div className="suit-obs-row-title">
                    <p className="suit-title suit-num">{snap.id}</p>
                    <StatusBadge status={snap.profile}>{t(`app.${snap.profile}`)}</StatusBadge>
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
                      variant={eligibility.allowed ? 'danger' : 'default'}
                      onClick={() => handleRequestRestore(snap)}
                    >
                      <ArchiveRestore size={14} aria-hidden />
                      {t('settingsModules.backup.restoreAction')}
                    </SuitButton>
                  </div>
                </div>
                <div className="suit-backup-meta suit-num">
                  <span>{snap.createdAtLabel}</span>
                  <span>{snap.sizeKb} KB</span>
                  <span>SHA-256: {snap.sha256Short}</span>
                  <span>v{snap.schemaVersion}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="suit-earning-actions">
        <SuitButton variant="primary" onClick={() => setScenario('creating')}>
          <HardDriveDownload size={14} aria-hidden />
          {t('settingsModules.backup.createPreview')}
        </SuitButton>
      </div>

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
              onClick={() => handleConfirmRestore()}
              disabled={!isRestoreConfirmationPhraseValid(confirmPhrase)}
            >
              <ArchiveRestore size={14} aria-hidden />
              {t('settingsModules.backup.confirmRestore')}
            </SuitButton>
          </>
        }
      >
        {restoreTarget && (
          <form className="suit-modal-form" onSubmit={handleConfirmRestore} noValidate>
            <p className="suit-modal-lead">
              {t('settingsModules.backup.restoreModalDesc', {
                id: restoreTarget.id,
                profile: t(`app.${restoreTarget.profile}`),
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
