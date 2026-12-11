import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ViewerRow } from '../../../shared/ipc';
import { useAction } from '../lib/useApi';
import { useUi } from '../lib/store';
import { num } from '../lib/format';

export function ViewerAdjustment({
  viewer,
  seasonId,
  unified,
  onClose,
}: {
  viewer: ViewerRow;
  seasonId: number | null;
  unified: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const act = useAction();
  const mode = useUi((s) => s.mode);
  const [kind, setKind] = useState<'giveaway' | 'loyalty' | 'unified' | 'tickets' | 'wallet'>(
    unified ? 'unified' : 'giveaway',
  );
  const [amount, setAmount] = useState('');
  const [exact, setExact] = useState(false);
  const setExactBalance = exact && mode === 'demo' && kind !== 'tickets';
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const delta = Number(amount);
  const balance =
    kind === 'giveaway'
      ? viewer.giveawayQp
      : kind === 'loyalty'
        ? viewer.loyaltyQp
        : kind === 'unified'
          ? viewer.giveawayQp + viewer.loyaltyQp
          : kind === 'wallet'
            ? (viewer.wallet?.available ?? 0)
            : viewer.tickets;
  const valid =
    (kind !== 'tickets' || seasonId !== null) &&
    (kind !== 'wallet' || (mode === 'demo' && viewer.wallet !== undefined)) &&
    /^-?\d+$/.test(amount) &&
    Number.isSafeInteger(delta) &&
    (setExactBalance ? delta >= 0 : delta !== 0 && Number.isSafeInteger(balance + delta) && balance + delta >= 0) &&
    reason.trim().length >= 3 &&
    reason.trim().length <= 500;

  return (
    <dialog
      ref={dialog}
      className="qr-panel m-auto w-[min(520px,90vw)] p-6 text-ink backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!valid || busy) return;
          setBusy(true);
          try {
            const payload = {
              userId: viewer.id,
              twitchUserId: viewer.twitchUserId,
              mode,
              amount: delta,
              reason: reason.trim(),
            };
            const result = await (setExactBalance && kind !== 'tickets'
              ? act('balances.set', { ...payload, mode: 'demo', kind, target: delta })
              : kind === 'tickets'
              ? act('tickets.adjust', { ...payload, seasonId: seasonId! })
              : kind === 'wallet'
                ? act('wallet.adjust', { ...payload, mode: 'demo' })
                : act('qp.adjust', { ...payload, kind }));
            if (result !== null) onClose();
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 className="qr-title text-cyan">{t('viewers.adjust.title')}</h2>
        <p className="text-sm">
          {viewer.displayName} · @{viewer.login}
        </p>
        <p className="text-xs text-warn">
          {t(`status.mode.${mode}`)} · {t('viewers.adjust.help')}
        </p>
        <fieldset disabled={busy} className="grid gap-3">
          <label className="text-xs text-ink-dim">
            {t('viewers.adjust.kind')}
            <select
              className="qr-input mt-1"
              value={kind}
              onChange={(event) => setKind(event.target.value as typeof kind)}
            >
              {unified ? (
                <option value="unified">QP</option>
              ) : (
                <>
                  <option value="giveaway">{t('viewers.col.giveawayQp')}</option>
                  <option value="loyalty">{t('viewers.col.loyaltyQp')}</option>
                </>
              )}
              {mode === 'demo' && viewer.wallet !== undefined && (
                <option value="wallet">{t('viewers.col.walletAvailable')}</option>
              )}
              <option value="tickets" disabled={seasonId === null}>
                {t('viewers.col.tickets')}
              </option>
            </select>
          </label>
          {mode === 'demo' && kind !== 'tickets' && (
            <label>
              <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />{' '}
              {t('viewers.adjust.exact')}
            </label>
          )}
          <label className="text-xs text-ink-dim">
            {t(setExactBalance ? 'viewers.adjust.exact' : 'viewers.adjust.amount')}
            <input
              className="qr-input mt-1"
              type="number"
              step={1}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          </label>
          <p className="qr-num text-sm">
            {num(balance)} → {valid ? num(setExactBalance ? delta : balance + delta) : '—'}
          </p>
          <label className="text-xs text-ink-dim">
            {t('viewers.adjust.reason')}
            <textarea
              className="qr-input mt-1"
              minLength={3}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
            />
          </label>
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" className="qr-btn" disabled={busy} onClick={onClose}>
            {t('viewers.adjust.cancel')}
          </button>
          <button type="submit" className="qr-btn" disabled={busy || !valid}>
            {t('viewers.adjust.submit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
