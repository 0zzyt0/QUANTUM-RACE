import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAction } from '../lib/useApi';
import { useUi } from '../lib/store';
import type { ViewerRow } from '../../../shared/ipc';

export function BalanceReset({ viewer, onClose }: { viewer?: ViewerRow; onClose: () => void }) {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  const act = useAction();
  const [reason, setReason] = useState('');
  const [tickets, setTickets] = useState(false);
  const [wallet, setWallet] = useState(false);
  const [qp, setQp] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <div className="rounded border border-crit/50 p-4 grid gap-3">
      <h3 className="qr-title text-crit">
        {t('balanceReset.title')} · {viewer?.login ?? t('balanceReset.all')}
      </h3>
      <p className="text-sm text-ink-dim">{t('balanceReset.help')}</p>
      <fieldset disabled={busy} className="grid gap-3">
        {mode === 'demo' && (
          <label>
            <input type="checkbox" checked={qp} onChange={(e) => setQp(e.target.checked)} />{' '}
            {t('balanceReset.qp')}
          </label>
        )}
        <label>
          <input type="checkbox" checked={tickets} onChange={(e) => setTickets(e.target.checked)} />{' '}
          {t('balanceReset.includeTickets')}
        </label>
        {mode === 'demo' && (
          <label>
            <input type="checkbox" checked={wallet} onChange={(e) => setWallet(e.target.checked)} />{' '}
            {t('balanceReset.wallet')}
          </label>
        )}
        <textarea
          className="qr-input"
          value={reason}
          maxLength={500}
          placeholder={t('balanceReset.reason')}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex gap-2">
          <button
            type="button"
            className="qr-btn qr-btn-danger"
            disabled={reason.trim().length < 3 || (mode === 'demo' && !qp && !tickets && !wallet)}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await act('balances.reset', {
                  userId: viewer?.id,
                  twitchUserId: viewer?.twitchUserId,
                  mode,
                  reason: reason.trim(),
                  tickets,
                  wallet: mode === 'demo' && wallet,
                  qp: mode !== 'demo' || qp,
                });
                if (r) onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('balanceReset.title')}
          </button>
          <button type="button" className="qr-btn" onClick={onClose}>
            {t('confirm.cancel')}
          </button>
        </div>
      </fieldset>
    </div>
  );
}
