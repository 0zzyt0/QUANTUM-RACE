import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Eraser, Minus, Plus } from 'lucide-react';
import { SegmentedControl, SuitButton, SuitModal } from '@quantum-race/suit-ui';
import { economyIpc, type BalanceKind, type ViewerSummary } from '../ipc';
import {
  BALANCE_KINDS,
  RESET_ALL_PHRASE,
  balanceErrorKey,
  canResetTickets,
  isResetSelectionValid,
  signedAdjustAmount,
  type AdjustDirection,
} from './balanceAdminModels';
import { MAX_AUDIT_REASON_LEN, validateQuarantineReason } from './viewerHelpers';

interface Props {
  /** The viewer on screen; `null` leaves only the reset-all action. */
  viewer: ViewerSummary | null;
  environment: 'demo' | 'production' | null;
  onViewerUpdated: (v: ViewerSummary) => void;
  /** Called after any change, so totals elsewhere can reload. */
  onBalancesChanged?: () => void;
}

type Dialog =
  { type: 'adjust'; kind: BalanceKind; amount: number } | { type: 'reset'; all: boolean };

/**
 * Balance administration (SQP-062): audited manual QC/Ticket adjustments and
 * balance resets through `economyIpc`. Every write asks for a reason in a
 * confirmation dialog; Rust validates and audits everything again.
 */
export function BalanceAdminPanel({
  viewer,
  environment,
  onViewerUpdated,
  onBalancesChanged,
}: Props) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<BalanceKind>('qc');
  const [direction, setDirection] = useState<AdjustDirection>('add');
  const [amount, setAmount] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [reason, setReason] = useState('');
  const [resetQc, setResetQc] = useState(true);
  const [resetTickets, setResetTickets] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const ticketsResettable = canResetTickets(environment);

  const openDialog = (d: Dialog) => {
    setReason('');
    setPhrase('');
    setDialogError(null);
    setResetQc(true);
    setResetTickets(false);
    setDialog(d);
  };

  const handleAdjust = (e: FormEvent) => {
    e.preventDefault();
    const check = signedAdjustAmount(amount, direction);
    if (!check.ok) {
      setFormError(t(check.errorKey));
      return;
    }
    setFormError(null);
    setNotice(null);
    openDialog({ type: 'adjust', kind, amount: check.amount });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!dialog) return;
    const check = validateQuarantineReason(reason);
    if (!check.ok) {
      setDialogError(t(check.errorKey));
      return;
    }
    if (dialog.type === 'reset') {
      if (!isResetSelectionValid(resetQc, resetTickets && ticketsResettable)) {
        setDialogError(t('balances.errors.selectOne'));
        return;
      }
      if (dialog.all && phrase.trim() !== RESET_ALL_PHRASE) {
        setDialogError(t('balances.errors.phrase', { phrase: RESET_ALL_PHRASE }));
        return;
      }
    }
    setBusy(true);
    setDialogError(null);
    try {
      if (dialog.type === 'adjust') {
        if (!viewer) return;
        const updated = await economyIpc.adjustBalance(
          viewer,
          dialog.kind,
          dialog.amount,
          check.trimmed,
        );
        onViewerUpdated(updated);
        setAmount('');
        setNotice(t('balances.adjusted'));
      } else {
        const target = dialog.all || !viewer ? null : viewer;
        const summary = await economyIpc.resetBalances(
          target,
          resetQc,
          resetTickets && ticketsResettable,
          check.trimmed,
        );
        if (viewer) {
          const fresh = await economyIpc.getViewer(viewer.login);
          if (fresh) onViewerUpdated(fresh);
        }
        setNotice(t('balances.resetDone', { users: summary.users, changed: summary.changed }));
      }
      onBalancesChanged?.();
      setDialog(null);
    } catch (err) {
      const mapped = balanceErrorKey(err);
      setDialogError(`${t(mapped.key)}${mapped.code ? ` (${mapped.code})` : ''}`);
    } finally {
      setBusy(false);
    }
  };

  const kindOptions = BALANCE_KINDS.map((k) => ({ value: k, label: t(`balances.kinds.${k}`) }));
  const directionOptions = [
    { value: 'add' as const, label: t('balances.add'), icon: Plus },
    { value: 'remove' as const, label: t('balances.remove'), icon: Minus },
  ];

  return (
    <div className="suit-balance-admin">
      {viewer && (
        <form className="suit-balance-adjust" onSubmit={handleAdjust} noValidate>
          <span className="suit-field-label">{t('balances.adjustTitle')}</span>
          <div className="suit-balance-row">
            <SegmentedControl
              value={kind}
              options={kindOptions}
              onChange={setKind}
              ariaLabel={t('balances.kindLabel')}
            />
            <SegmentedControl
              value={direction}
              options={directionOptions}
              onChange={setDirection}
              ariaLabel={t('balances.directionLabel')}
            />
            <input
              type="text"
              inputMode="numeric"
              className={`suit-input suit-num${formError ? ' is-invalid' : ''}`}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={t('balances.amountPlaceholder')}
              aria-label={t('balances.amountLabel')}
              autoComplete="off"
            />
            <SuitButton type="submit" variant="primary" disabled={amount.trim() === ''}>
              {t('balances.adjustAction')}
            </SuitButton>
          </div>
          <span className="suit-hint">{t('balances.adjustHint')}</span>
          {formError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>{formError}</span>
            </div>
          )}
        </form>
      )}

      <div className="suit-balance-row">
        {viewer && (
          <SuitButton variant="danger" onClick={() => openDialog({ type: 'reset', all: false })}>
            <Eraser size={14} aria-hidden />
            {t('balances.resetViewer', { login: viewer.login })}
          </SuitButton>
        )}
        <SuitButton variant="danger" onClick={() => openDialog({ type: 'reset', all: true })}>
          <Eraser size={14} aria-hidden />
          {t('balances.resetAll')}
        </SuitButton>
      </div>

      {notice && (
        <div className="suit-inline-alert is-ok" role="status">
          <Check size={15} aria-hidden />
          <span>{notice}</span>
        </div>
      )}

      <SuitModal
        open={dialog !== null}
        title={dialog?.type === 'adjust' ? t('balances.adjustTitle') : t('balances.resetTitle')}
        code="AUDIT"
        tone={dialog?.type === 'adjust' && dialog.amount > 0 ? 'emerald' : 'crimson'}
        onClose={() => !busy && setDialog(null)}
      >
        {dialog && (
          <form className="suit-modal-form" onSubmit={(e) => void submit(e)}>
            <p className="suit-panel-desc">
              {dialog.type === 'adjust'
                ? t(dialog.amount > 0 ? 'balances.confirmAdd' : 'balances.confirmRemove', {
                    amount: Math.abs(dialog.amount),
                    kind: t(`balances.kinds.${dialog.kind}`),
                    login: viewer?.login ?? '',
                  })
                : dialog.all
                  ? t('balances.confirmResetAll')
                  : t('balances.confirmResetViewer', { login: viewer?.login ?? '' })}
            </p>

            {dialog.type === 'reset' && (
              <div className="suit-obs-presets">
                <label className="suit-obs-check">
                  <input
                    type="checkbox"
                    checked={resetQc}
                    disabled={busy}
                    onChange={(e) => setResetQc(e.target.checked)}
                  />
                  <span>{t('balances.kinds.qc')}</span>
                </label>
                <label className="suit-obs-check">
                  <input
                    type="checkbox"
                    checked={resetTickets && ticketsResettable}
                    disabled={busy || !ticketsResettable}
                    onChange={(e) => setResetTickets(e.target.checked)}
                  />
                  <span>{t('balances.kinds.tickets')}</span>
                </label>
                {!ticketsResettable && (
                  <span className="suit-hint">{t('balances.ticketsDemoOnly')}</span>
                )}
              </div>
            )}

            <label className="suit-field">
              <span className="suit-field-label">{t('viewers.reasonLabel')}</span>
              <textarea
                className="suit-textarea"
                rows={3}
                maxLength={MAX_AUDIT_REASON_LEN}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('viewers.reasonPlaceholder')}
                disabled={busy}
              />
            </label>

            {dialog.type === 'reset' && dialog.all && (
              <label className="suit-field">
                <span className="suit-field-label">
                  {t('balances.phraseLabel', { phrase: RESET_ALL_PHRASE })}
                </span>
                <input
                  type="text"
                  className="suit-input suit-num"
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  disabled={busy}
                  autoComplete="off"
                />
              </label>
            )}

            {dialogError && (
              <div className="suit-inline-alert is-error" role="alert">
                <AlertTriangle size={15} aria-hidden />
                <span>{dialogError}</span>
              </div>
            )}

            <div className="suit-modal-footer">
              <SuitButton onClick={() => setDialog(null)} disabled={busy}>
                {t('viewers.cancel')}
              </SuitButton>
              <SuitButton
                type="submit"
                variant={dialog.type === 'adjust' && dialog.amount > 0 ? 'primary' : 'danger'}
                disabled={busy}
              >
                {busy ? t('viewers.saving') : t('balances.confirmAction')}
              </SuitButton>
            </div>
          </form>
        )}
      </SuitModal>
    </div>
  );
}
