import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Check,
  Coins,
  Pencil,
  RefreshCw,
  Search,
  Ticket,
  Trash2,
  Users,
} from 'lucide-react';
import {
  EmptyState,
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  TelemetryStat,
  type SegmentedOption,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import {
  economyIpc,
  isIpcError,
  type BalanceKind,
  type BankViewerPage,
  type BankViewerRow,
  type GlobalBalances,
} from '../ipc';
import {
  BANK_MAX_AMOUNT,
  classifyBankViewer,
  filterBankViewers,
  parseBankInt,
  type BankFilterKind,
} from '../components/bankModels';

const PAGE_SIZE = 100;

type GlobalModalKind = null | 'zeroAll' | 'creditAll' | 'seizeAll';

/**
 * Dedicated `BANCO` console (`SQP-070`):
 * - Color-coded audience roster (Purple = Subscribers, Green = Followers, Gray = Non-followers)
 * - Live yellow presence dot (`●`) silently updated every 5 min from Twitch chatters
 * - Per-viewer `EDITAR SALDO` and `PONER A 0`
 * - Global `PONER A 0 A TODOS`, `INGRESAR A TODOS` (active live users by default), and `REQUISAR A TODOS`
 */
export function BankPage() {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';
  const fmt = useMemo(() => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES'), [locale]);

  const [totals, setTotals] = useState<GlobalBalances | null>(null);
  const [page, setPage] = useState<BankViewerPage | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<BankFilterKind>('all');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Per-viewer modals
  const [editTarget, setEditTarget] = useState<BankViewerRow | null>(null);
  const [editQc, setEditQc] = useState('');
  const [editTickets, setEditTickets] = useState('');
  const [editReason, setEditReason] = useState('');

  const [zeroTarget, setZeroTarget] = useState<BankViewerRow | null>(null);
  const [zeroReason, setZeroReason] = useState('');

  // Global modals
  const [globalModal, setGlobalModal] = useState<GlobalModalKind>(null);
  const [bulkKind, setBulkKind] = useState<BalanceKind>('qc');
  const [bulkAmount, setBulkAmount] = useState('500');
  const [bulkOnlyLive, setBulkOnlyLive] = useState(true);
  const [zeroAllQc, setZeroAllQc] = useState(true);
  const [zeroAllTickets, setZeroAllTickets] = useState(true);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkConfirmText, setBulkConfirmText] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [bal, list] = await Promise.all([
        economyIpc.getGlobalBalances(),
        economyIpc.listBankViewers(search.trim(), PAGE_SIZE, offset),
      ]);
      setTotals(bal);
      setPage(list);
      setLoadError(null);
    } catch {
      setLoadError(t('bank.errors.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [search, offset, t]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const visibleRows = useMemo(
    () => (page ? filterBankViewers(page.rows, filter) : []),
    [page, filter],
  );

  const openEditModal = (row: BankViewerRow) => {
    setEditTarget(row);
    setEditQc(String(row.qc));
    setEditTickets(String(row.tickets));
    setEditReason('');
    setModalError(null);
  };

  const openZeroModal = (row: BankViewerRow) => {
    setZeroTarget(row);
    setZeroReason('');
    setModalError(null);
  };

  const openGlobalModal = (kind: Exclude<GlobalModalKind, null>) => {
    setGlobalModal(kind);
    setBulkKind('qc');
    setBulkAmount(kind === 'creditAll' ? '500' : '250');
    setBulkOnlyLive(kind === 'creditAll');
    setZeroAllQc(true);
    setZeroAllTickets(true);
    setBulkReason('');
    setBulkConfirmText('');
    setModalError(null);
  };

  const mapError = (err: unknown): string => {
    if (isIpcError(err)) {
      if (err.code === 'AUDIT_REASON_REQUIRED') return t('bank.errors.reasonRequired');
      if (err.code === 'OUT_OF_RANGE' || err.code === 'INVALID_ARGUMENT') {
        return t('bank.errors.invalidAmount');
      }
      if (err.code === 'CONFLICT') return t('bank.errors.identityChanged');
    }
    return t('bank.errors.actionFailed');
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget || submitting) return;
    const qcVal = parseBankInt(editQc, 0, BANK_MAX_AMOUNT);
    const ticketsVal = parseBankInt(editTickets, 0, BANK_MAX_AMOUNT);
    if (qcVal === null || ticketsVal === null) {
      setModalError(t('bank.errors.invalidAmount'));
      return;
    }
    if (editReason.trim().length < 3) {
      setModalError(t('bank.errors.reasonRequired'));
      return;
    }
    setSubmitting(true);
    setModalError(null);
    try {
      await economyIpc.setViewerBalances(
        { login: editTarget.login, userId: editTarget.userId },
        qcVal,
        ticketsVal,
        editReason.trim(),
      );
      setNotice(
        t('bank.notices.edited', {
          name: editTarget.displayName,
          qc: fmt.format(qcVal),
          tickets: fmt.format(ticketsVal),
        }),
      );
      setEditTarget(null);
      await refresh();
    } catch (err) {
      setModalError(mapError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleZeroSingle = async (e: FormEvent) => {
    e.preventDefault();
    if (!zeroTarget || submitting) return;
    if (zeroReason.trim().length < 3) {
      setModalError(t('bank.errors.reasonRequired'));
      return;
    }
    setSubmitting(true);
    setModalError(null);
    try {
      await economyIpc.setViewerBalances(
        { login: zeroTarget.login, userId: zeroTarget.userId },
        0,
        0,
        zeroReason.trim(),
      );
      setNotice(t('bank.notices.zeroedOne', { name: zeroTarget.displayName }));
      setZeroTarget(null);
      await refresh();
    } catch (err) {
      setModalError(mapError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGlobalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!globalModal || submitting) return;
    if (bulkReason.trim().length < 3) {
      setModalError(t('bank.errors.reasonRequired'));
      return;
    }
    if (globalModal === 'zeroAll') {
      if (!zeroAllQc && !zeroAllTickets) {
        setModalError(t('bank.errors.selectCurrency'));
        return;
      }
      if (bulkConfirmText.trim().toUpperCase() !== 'PONER A 0') {
        setModalError(t('bank.errors.confirmPhrase'));
        return;
      }
    }

    const parsedAmount =
      globalModal === 'zeroAll' ? 0 : parseBankInt(bulkAmount, 1, BANK_MAX_AMOUNT);
    if (globalModal !== 'zeroAll' && parsedAmount === null) {
      setModalError(t('bank.errors.invalidAmount'));
      return;
    }

    setSubmitting(true);
    setModalError(null);
    try {
      const input =
        globalModal === 'zeroAll'
          ? { type: 'zeroAll' as const, qc: zeroAllQc, tickets: zeroAllTickets }
          : globalModal === 'creditAll'
            ? {
                type: 'credit' as const,
                kind: bulkKind,
                amount: parsedAmount!,
                onlyLive: bulkOnlyLive,
              }
            : {
                type: 'seize' as const,
                kind: bulkKind,
                amount: parsedAmount!,
                onlyLive: bulkOnlyLive,
              };
      const summary = await economyIpc.bankBulkAction(input, bulkReason.trim());
      setNotice(
        t(`bank.notices.${globalModal}`, {
          users: fmt.format(summary.users),
          changed: fmt.format(summary.changed),
          moved: fmt.format(summary.totalMoved),
        }),
      );
      setGlobalModal(null);
      await refresh();
    } catch (err) {
      setModalError(mapError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const filterOptions: SegmentedOption<BankFilterKind>[] = [
    { value: 'all', label: t('bank.filters.all') },
    { value: 'live', label: t('bank.filters.live') },
    { value: 'subscriber', label: t('bank.filters.subscriber') },
    { value: 'follower', label: t('bank.filters.follower') },
    { value: 'guest', label: t('bank.filters.guest') },
  ];

  const currencyOptions: SegmentedOption<BalanceKind>[] = [
    { value: 'qc', label: 'QC', icon: Coins },
    { value: 'tickets', label: 'Tickets', icon: Ticket },
  ];

  const totalPages = page ? Math.max(1, Math.ceil(page.total / PAGE_SIZE)) : 1;
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('bank.title')}
        code="BANK-01"
        tone="amber"
        className="suit-span-2"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge
              status={page?.streamLive ? 'online' : 'standby'}
              showLed
              pulse={Boolean(page?.streamLive)}
            >
              {page?.streamLive
                ? t('bank.liveCountBadge', { count: page.liveCount })
                : t('bank.streamOfflineBadge')}
            </StatusBadge>
            <SuitButton onClick={() => void refresh()} disabled={loading}>
              <RefreshCw size={14} aria-hidden />
              {t('obs.refresh')}
            </SuitButton>
          </div>
        }
      >
        <div className="suit-arcade-console">
          {/* Top 3 Global Bank Buttons matching Aaron's Paint spec */}
          <div className="suit-bank-global-bar">
            <button
              type="button"
              className="suit-bank-global-btn is-zero"
              onClick={() => openGlobalModal('zeroAll')}
            >
              <Trash2 size={18} aria-hidden />
              <span>{t('bank.global.zeroAll')}</span>
            </button>
            <button
              type="button"
              className="suit-bank-global-btn is-credit"
              onClick={() => openGlobalModal('creditAll')}
            >
              <ArrowUpCircle size={18} aria-hidden />
              <span>{t('bank.global.creditAll')}</span>
            </button>
            <button
              type="button"
              className="suit-bank-global-btn is-seize"
              onClick={() => openGlobalModal('seizeAll')}
            >
              <ArrowDownCircle size={18} aria-hidden />
              <span>{t('bank.global.seizeAll')}</span>
            </button>
          </div>

          {/* Global Economy Totals */}
          <div className="suit-stats">
            <TelemetryStat
              label={t('home.qc')}
              value={totals?.qc ?? null}
              locale={locale}
              unit="QC"
              icon={Coins}
              tone="cyan"
            />
            <TelemetryStat
              label={t('home.tickets')}
              value={totals?.tickets ?? null}
              locale={locale}
              icon={Ticket}
              tone="amber"
            />
            <TelemetryStat
              label={t('home.wallets')}
              value={page?.total ?? totals?.wallets ?? null}
              locale={locale}
              icon={Users}
              tone="violet"
            />
          </div>

          {/* Color Legend + Live 5-min sync explanation */}
          <div className="suit-bank-legend">
            <span className="suit-bank-legend-item">
              <span className="suit-bank-dot is-live" aria-hidden />
              {t('bank.legend.live')}
            </span>
            <span className="suit-bank-legend-item is-subscriber">
              <span className="suit-bank-swatch is-subscriber" aria-hidden />
              {t('bank.legend.subscriber')}
            </span>
            <span className="suit-bank-legend-item is-follower">
              <span className="suit-bank-swatch is-follower" aria-hidden />
              {t('bank.legend.follower')}
            </span>
            <span className="suit-bank-legend-item is-guest">
              <span className="suit-bank-swatch is-guest" aria-hidden />
              {t('bank.legend.guest')}
            </span>
          </div>

          {notice && (
            <div className="suit-inline-alert is-ok" role="status">
              <Check size={15} aria-hidden />
              <span>{notice}</span>
            </div>
          )}

          {loadError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>{loadError}</span>
            </div>
          )}

          {/* Search & Filters */}
          <div className="suit-bank-toolbar">
            <label className="suit-bank-search">
              <Search size={15} aria-hidden />
              <input
                type="search"
                className="suit-input suit-input-plain"
                placeholder={t('bank.searchPlaceholder')}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
              />
            </label>

            <SegmentedControl
              value={filter}
              options={filterOptions}
              onChange={setFilter}
              ariaLabel={t('bank.filters.label')}
            />
          </div>

          {/* Bank Viewer Ledger Table */}
          {visibleRows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t('bank.emptyTitle')}
              description={t('bank.emptyDesc')}
            />
          ) : (
            <div className="suit-bank-table-wrap">
              <table className="suit-bank-table">
                <thead>
                  <tr>
                    <th className="is-presence" aria-label={t('bank.columns.live')}>
                      ●
                    </th>
                    <th>{t('bank.columns.viewer')}</th>
                    <th className="is-num">{t('bank.columns.qc')}</th>
                    <th className="is-num">{t('bank.columns.tickets')}</th>
                    <th className="is-actions">{t('bank.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => {
                    const tier = classifyBankViewer(row);
                    return (
                      <tr key={row.userId} className={`suit-bank-row is-tier-${tier}`}>
                        <td className="is-presence">
                          <span
                            className={`suit-bank-dot${row.isLive ? ' is-live' : ''}`}
                            title={row.isLive ? t('bank.liveTooltip') : t('bank.offlineTooltip')}
                            aria-label={
                              row.isLive ? t('bank.liveTooltip') : t('bank.offlineTooltip')
                            }
                          />
                        </td>
                        <td>
                          <div className="suit-bank-user">
                            <span className={`suit-bank-username is-tier-${tier}`}>
                              {row.displayName}
                            </span>
                            <span className="suit-hint suit-num">@{row.login}</span>
                            {row.subTier && (
                              <span className="suit-bank-tag is-sub suit-num">
                                {row.subTier.toUpperCase()}
                              </span>
                            )}
                            {row.quarantined && (
                              <span className="suit-bank-tag is-warn">
                                {t('bank.badges.quarantined')}
                              </span>
                            )}
                            {row.blacklisted && (
                              <span className="suit-bank-tag is-danger">
                                {t('bank.badges.blacklisted')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="is-num suit-num suit-bank-val-qc">{fmt.format(row.qc)}</td>
                        <td className="is-num suit-num suit-bank-val-tickets">
                          {fmt.format(row.tickets)}
                        </td>
                        <td className="is-actions">
                          <div className="suit-bank-row-actions">
                            <SuitButton variant="primary" onClick={() => openEditModal(row)}>
                              <Pencil size={13} aria-hidden />
                              {t('bank.rowActions.editBalance')}
                            </SuitButton>
                            <SuitButton variant="danger" onClick={() => openZeroModal(row)}>
                              <Trash2 size={13} aria-hidden />
                              {t('bank.rowActions.zeroWallet')}
                            </SuitButton>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="suit-directory-pager suit-num">
              <SuitButton
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
              >
                ←
              </SuitButton>
              <span>
                {currentPage} / {totalPages}
              </span>
              <SuitButton
                disabled={currentPage >= totalPages}
                onClick={() => setOffset((o) => o + PAGE_SIZE)}
              >
                →
              </SuitButton>
            </div>
          )}
        </div>
      </SuitPanel>

      {/* Modal: Edit Single Viewer Balance */}
      <SuitModal
        open={editTarget !== null}
        title={t('bank.modals.editTitle', { name: editTarget?.displayName ?? '' })}
        code="BANK-EDIT"
        tone="cyan"
        onClose={() => setEditTarget(null)}
        footer={
          <>
            <SuitButton onClick={() => setEditTarget(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="primary"
              disabled={submitting}
              onClick={() => {
                const form = document.getElementById(
                  'suit-bank-edit-form',
                ) as HTMLFormElement | null;
                form?.requestSubmit();
              }}
            >
              {t('bank.modals.saveBalance')}
            </SuitButton>
          </>
        }
      >
        <form id="suit-bank-edit-form" className="suit-modal-form" onSubmit={handleEditSubmit}>
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">{t('bank.columns.qc')}</span>
              <input
                type="number"
                min={0}
                max={BANK_MAX_AMOUNT}
                className="suit-input suit-num suit-input-plain"
                value={editQc}
                onChange={(e) => setEditQc(e.target.value)}
                required
              />
            </label>
            <label className="suit-field">
              <span className="suit-field-label">{t('bank.columns.tickets')}</span>
              <input
                type="number"
                min={0}
                max={BANK_MAX_AMOUNT}
                className="suit-input suit-num suit-input-plain"
                value={editTickets}
                onChange={(e) => setEditTickets(e.target.value)}
                required
              />
            </label>
          </div>
          <label className="suit-field">
            <span className="suit-field-label">{t('bank.modals.reasonLabel')}</span>
            <input
              type="text"
              className="suit-input suit-input-plain"
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder={t('bank.modals.reasonPlaceholder')}
              minLength={3}
              maxLength={200}
              required
            />
          </label>
          {modalError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{modalError}</span>
            </div>
          )}
        </form>
      </SuitModal>

      {/* Modal: Zero Single Viewer Wallet */}
      <SuitModal
        open={zeroTarget !== null}
        title={t('bank.modals.zeroOneTitle', { name: zeroTarget?.displayName ?? '' })}
        code="BANK-ZERO"
        tone="crimson"
        onClose={() => setZeroTarget(null)}
        footer={
          <>
            <SuitButton onClick={() => setZeroTarget(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              disabled={submitting}
              onClick={() => {
                const form = document.getElementById(
                  'suit-bank-zero-form',
                ) as HTMLFormElement | null;
                form?.requestSubmit();
              }}
            >
              {t('bank.rowActions.zeroWallet')}
            </SuitButton>
          </>
        }
      >
        <form id="suit-bank-zero-form" className="suit-modal-form" onSubmit={handleZeroSingle}>
          <p className="suit-modal-lead">
            {t('bank.modals.zeroOneDesc', {
              name: zeroTarget?.displayName ?? '',
              qc: fmt.format(zeroTarget?.qc ?? 0),
              tickets: fmt.format(zeroTarget?.tickets ?? 0),
            })}
          </p>
          <label className="suit-field">
            <span className="suit-field-label">{t('bank.modals.reasonLabel')}</span>
            <input
              type="text"
              className="suit-input suit-input-plain"
              value={zeroReason}
              onChange={(e) => setZeroReason(e.target.value)}
              placeholder={t('bank.modals.reasonPlaceholder')}
              minLength={3}
              maxLength={200}
              required
            />
          </label>
          {modalError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{modalError}</span>
            </div>
          )}
        </form>
      </SuitModal>

      {/* Modal: Global Operations (PONER A 0 A TODOS / INGRESAR A TODOS / REQUISAR A TODOS) */}
      <SuitModal
        open={globalModal !== null}
        title={globalModal ? t(`bank.modals.${globalModal}Title`) : ''}
        code={
          globalModal === 'zeroAll'
            ? 'BANK-RESET'
            : globalModal === 'creditAll'
              ? 'BANK-DROP'
              : 'BANK-SEIZE'
        }
        tone={
          globalModal === 'zeroAll' ? 'crimson' : globalModal === 'creditAll' ? 'emerald' : 'amber'
        }
        onClose={() => setGlobalModal(null)}
        footer={
          <>
            <SuitButton onClick={() => setGlobalModal(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant={globalModal === 'zeroAll' ? 'danger' : 'primary'}
              disabled={submitting}
              onClick={() => {
                const form = document.getElementById(
                  'suit-bank-bulk-form',
                ) as HTMLFormElement | null;
                form?.requestSubmit();
              }}
            >
              {globalModal ? t(`bank.global.${globalModal}`) : ''}
            </SuitButton>
          </>
        }
      >
        <form id="suit-bank-bulk-form" className="suit-modal-form" onSubmit={handleGlobalSubmit}>
          {globalModal && <p className="suit-modal-lead">{t(`bank.modals.${globalModal}Desc`)}</p>}

          {globalModal === 'zeroAll' ? (
            <>
              <div className="suit-obs-presets">
                <label className="suit-obs-check">
                  <input
                    type="checkbox"
                    checked={zeroAllQc}
                    onChange={(e) => setZeroAllQc(e.target.checked)}
                  />
                  <span>{t('bank.modals.includeQc')}</span>
                </label>
                <label className="suit-obs-check">
                  <input
                    type="checkbox"
                    checked={zeroAllTickets}
                    onChange={(e) => setZeroAllTickets(e.target.checked)}
                  />
                  <span>{t('bank.modals.includeTickets')}</span>
                </label>
              </div>
              <label className="suit-field">
                <span className="suit-field-label">{t('bank.modals.confirmPhraseLabel')}</span>
                <input
                  type="text"
                  className="suit-input suit-num suit-input-plain"
                  value={bulkConfirmText}
                  onChange={(e) => setBulkConfirmText(e.target.value)}
                  placeholder="PONER A 0"
                  required
                />
              </label>
            </>
          ) : (
            <>
              <div className="suit-earning-grid">
                <div className="suit-field">
                  <span className="suit-field-label">{t('bank.modals.currencyLabel')}</span>
                  <SegmentedControl
                    value={bulkKind}
                    options={currencyOptions}
                    onChange={setBulkKind}
                    ariaLabel={t('bank.modals.currencyLabel')}
                  />
                </div>
                <label className="suit-field">
                  <span className="suit-field-label">{t('bank.modals.amountLabel')}</span>
                  <input
                    type="number"
                    min={1}
                    max={BANK_MAX_AMOUNT}
                    className="suit-input suit-num suit-input-plain"
                    value={bulkAmount}
                    onChange={(e) => setBulkAmount(e.target.value)}
                    required
                  />
                </label>
              </div>

              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={bulkOnlyLive}
                  onChange={(e) => setBulkOnlyLive(e.target.checked)}
                />
                <span>{t('bank.modals.onlyLiveLabel', { count: page?.liveCount ?? 0 })}</span>
              </label>
            </>
          )}

          <label className="suit-field">
            <span className="suit-field-label">{t('bank.modals.reasonLabel')}</span>
            <input
              type="text"
              className="suit-input suit-input-plain"
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder={t('bank.modals.reasonPlaceholder')}
              minLength={3}
              maxLength={200}
              required
            />
          </label>

          {modalError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{modalError}</span>
            </div>
          )}
        </form>
      </SuitModal>
    </div>
  );
}
