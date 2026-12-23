import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Coins,
  Search,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  TrendingUp,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  SuitButton,
  SuitModal,
  TelemetryStat,
  formatTelemetryNumber,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { appIpc, economyIpc, type ViewerSummary } from '../ipc';
import { BalanceAdminPanel } from './BalanceAdminPanel';
import {
  MAX_AUDIT_REASON_LEN,
  MIN_AUDIT_REASON_LEN,
  mapEconomyError,
  normalizeViewerLogin,
  validateQuarantineReason,
  type MappedEconomyError,
} from './viewerHelpers';

export interface ViewerControlPanelProps {
  /** Optional initial viewer (used in SSR/tests; runtime fetches from Rust IPC). */
  initialViewer?: ViewerSummary | null;
  /** Called after a balance adjustment or reset (SQP-062). */
  onBalancesChanged?: () => void;
}

/**
 * Live viewer inspection and audited quarantine control panel.
 * Strictly reads/writes through Claude's `economyIpc` contract (`src/ipc/economy.ts`).
 */
export function ViewerControlPanel({
  initialViewer = null,
  onBalancesChanged,
}: ViewerControlPanelProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [query, setQuery] = useState(initialViewer?.login ?? '');
  const [viewer, setViewer] = useState<ViewerSummary | null>(initialViewer);
  const [searchedLogin, setSearchedLogin] = useState<string | null>(
    initialViewer ? initialViewer.login : null,
  );
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState<MappedEconomyError | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<MappedEconomyError | null>(null);
  const [environment, setEnvironment] = useState<'demo' | 'production' | null>(null);

  useEffect(() => {
    let alive = true;
    appIpc
      .getStatus()
      .then((s) => {
        if (alive) setEnvironment(s.environment);
      })
      .catch(() => {
        if (alive) setEnvironment(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const login = normalizeViewerLogin(query);
    if (!login) return;

    setLoading(true);
    setLookupError(null);
    setSearchedLogin(login);
    try {
      const result = await economyIpc.getViewer(login);
      setViewer(result);
    } catch (err) {
      setViewer(null);
      setLookupError(mapEconomyError(err));
    } finally {
      setLoading(false);
    }
  };

  const openQuarantineModal = () => {
    setReason('');
    setModalError(null);
    setModalOpen(true);
  };

  const submitQuarantine = async (e: FormEvent) => {
    e.preventDefault();
    if (!viewer) return;

    const check = validateQuarantineReason(reason);
    if (!check.ok) {
      setModalError({ key: check.errorKey });
      return;
    }

    setSubmitting(true);
    setModalError(null);
    try {
      const updated = await economyIpc.setQuarantine(
        viewer.login,
        !viewer.quarantined,
        check.trimmed,
      );
      setViewer(updated);
      setModalOpen(false);
      setReason('');
    } catch (err) {
      setModalError(mapEconomyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const nextQuarantined = viewer ? !viewer.quarantined : true;

  return (
    <div className="suit-viewer-ctrl">
      <form className="suit-search-bar" onSubmit={(e) => void handleSearch(e)}>
        <div className="suit-input-wrap">
          <Search size={15} className="suit-input-icon" aria-hidden />
          <input
            type="text"
            className="suit-input suit-num"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('viewers.searchPlaceholder')}
            aria-label={t('viewers.searchLabel')}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <SuitButton
          type="submit"
          variant="primary"
          disabled={loading || normalizeViewerLogin(query).length === 0}
        >
          {loading ? t('viewers.searching') : t('viewers.searchAction')}
        </SuitButton>
      </form>

      {lookupError && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={16} aria-hidden />
          <span>
            {t(lookupError.key)}
            {lookupError.code ? ` (${lookupError.code})` : ''}
          </span>
        </div>
      )}

      {!viewer && !lookupError && (
        <EmptyState
          icon={searchedLogin ? UserX : Search}
          title={
            searchedLogin
              ? t('viewers.notFoundTitle', { login: searchedLogin })
              : t('viewers.idleTitle')
          }
          description={searchedLogin ? t('viewers.notFoundDesc') : t('viewers.idleDesc')}
        />
      )}

      {viewer && (
        <div className="suit-viewer-card">
          <div className="suit-viewer-head">
            <div>
              <h3 className="suit-viewer-name">{viewer.displayName}</h3>
              <p className="suit-num suit-viewer-login">@{viewer.login}</p>
            </div>
            <div className="suit-viewer-badges">
              <StatusBadge status={viewer.isFollower ? 'online' : 'standby'} showLed>
                {viewer.isFollower ? t('viewers.follower') : t('viewers.notFollower')}
              </StatusBadge>
              {viewer.quarantined && (
                <StatusBadge status="error" showLed pulse>
                  {t('viewers.quarantined')}
                </StatusBadge>
              )}
              {viewer.blacklisted && (
                <StatusBadge status="warning" showLed>
                  {t('viewers.blacklisted')}
                </StatusBadge>
              )}
            </div>
          </div>

          <div className="suit-stats">
            <TelemetryStat
              label={t('home.qc')}
              value={viewer.wallet.qc}
              locale={locale}
              unit="QC"
              sublabel={t('viewers.qcBreakdown', {
                giveaway: formatTelemetryNumber(viewer.wallet.giveawayQc, locale),
                loyalty: formatTelemetryNumber(viewer.wallet.loyaltyQc, locale),
              })}
              icon={Coins}
              tone="cyan"
            />
            <TelemetryStat
              label={t('home.tickets')}
              value={viewer.wallet.tickets}
              locale={locale}
              icon={Ticket}
              tone="amber"
            />
            <TelemetryStat
              label={t('viewers.lifetimeQc')}
              value={viewer.wallet.lifetimeQc}
              locale={locale}
              unit="QC"
              icon={TrendingUp}
              tone="violet"
            />
          </div>

          <div className="suit-viewer-foot">
            <p className="suit-viewer-policy">
              {viewer.quarantined
                ? t('viewers.policyQuarantined')
                : viewer.blacklisted
                  ? t('viewers.policyBlacklisted')
                  : viewer.isFollower
                    ? t('viewers.policyActive')
                    : t('viewers.policyNotFollower')}
            </p>
            <SuitButton
              variant={viewer.quarantined ? 'primary' : 'danger'}
              onClick={openQuarantineModal}
            >
              {viewer.quarantined ? (
                <>
                  <ShieldCheck size={15} aria-hidden /> {t('viewers.releaseQuarantine')}
                </>
              ) : (
                <>
                  <ShieldAlert size={15} aria-hidden /> {t('viewers.enableQuarantine')}
                </>
              )}
            </SuitButton>
          </div>
        </div>
      )}

      <BalanceAdminPanel
        viewer={viewer}
        environment={environment}
        onViewerUpdated={setViewer}
        onBalancesChanged={onBalancesChanged}
      />

      <SuitModal
        open={modalOpen && viewer !== null}
        title={nextQuarantined ? t('viewers.modalEnableTitle') : t('viewers.modalReleaseTitle')}
        code="AUDIT"
        tone={nextQuarantined ? 'crimson' : 'emerald'}
        onClose={() => !submitting && setModalOpen(false)}
      >
        {viewer && (
          <form onSubmit={(e) => void submitQuarantine(e)} className="suit-modal-form">
            <p className="suit-panel-desc">
              <UserCheck size={14} className="suit-inline-icon" aria-hidden />{' '}
              {nextQuarantined
                ? t('viewers.modalEnableDesc', {
                    name: viewer.displayName,
                    login: viewer.login,
                  })
                : t('viewers.modalReleaseDesc', {
                    name: viewer.displayName,
                    login: viewer.login,
                  })}
            </p>

            <label className="suit-field">
              <span className="suit-field-label">{t('viewers.reasonLabel')}</span>
              <textarea
                className="suit-textarea"
                rows={3}
                maxLength={MAX_AUDIT_REASON_LEN}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('viewers.reasonPlaceholder')}
                disabled={submitting}
              />
              <span className="suit-hint suit-num">
                {reason.trim().length} / {MAX_AUDIT_REASON_LEN} (min {MIN_AUDIT_REASON_LEN})
              </span>
            </label>

            {modalError && (
              <div className="suit-inline-alert is-error" role="alert">
                <AlertTriangle size={15} aria-hidden />
                <span>
                  {t(modalError.key)}
                  {modalError.code ? ` (${modalError.code})` : ''}
                </span>
              </div>
            )}

            <div className="suit-modal-footer">
              <SuitButton onClick={() => setModalOpen(false)} disabled={submitting}>
                {t('viewers.cancel')}
              </SuitButton>
              <SuitButton
                type="submit"
                variant={nextQuarantined ? 'danger' : 'primary'}
                disabled={submitting}
              >
                {submitting
                  ? t('viewers.saving')
                  : nextQuarantined
                    ? t('viewers.confirmEnable')
                    : t('viewers.confirmRelease')}
              </SuitButton>
            </div>
          </form>
        )}
      </SuitModal>
    </div>
  );
}
