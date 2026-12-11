import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Panel } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';

interface RecoveryRow {
  id: number;
  name: string;
  state: string;
  viewers: number;
  tickets: number;
  blocked: boolean;
  digest: string;
}

export function WalletRecovery() {
  const { t } = useTranslation();
  const act = useAction();
  const { data, reload } = useApi<RecoveryRow[]>('wallet.recoveryPreview', {}, { pollMs: 5000 });
  const [busy, setBusy] = useState(false);
  const { data: config, reload: reloadConfig } = useApi<{ tickets: { unifiedQp?: boolean } }>('config.get');
  const unify = async () => {
    setBusy(true);
    try { await act('economy.enablePermanentQp', {}); reloadConfig(); } finally { setBusy(false); }
  };
  const recover = async (row: RecoveryRow) => {
    setBusy(true);
    try {
      await act('wallet.recoveryApply', { seasonId: row.id, expectedTickets: row.tickets, expectedDigest: row.digest });
      reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t('walletRecovery.title')}>
      {config && <div className="mb-4 flex flex-wrap items-center gap-3">
        <span>{t(config.tickets.unifiedQp ? 'walletRecovery.unified' : 'walletRecovery.unifyHelp')}</span>
        {!config.tickets.unifiedQp && <button type="button" className="qr-btn" disabled={busy} onClick={() => void unify()}>{t('walletRecovery.unify')}</button>}
      </div>}
      <p className="mb-3 text-ink-dim">{t('walletRecovery.help')}</p>
      {!data ? <p>{t('app.loading')}</p> : data.length === 0 ? <p>{t('walletRecovery.empty')}</p> : (
        <div className="max-h-96 overflow-auto">
          <table className="qr-table">
            <thead><tr><th>{t('walletRecovery.giveaway')}</th><th>{t('walletRecovery.viewers')}</th><th>{t('walletRecovery.tickets')}</th><th>{t('walletRecovery.action')}</th></tr></thead>
            <tbody>{data.map((row) => (
              <tr key={row.id}>
                <td>{row.name} <span className="text-ink-dim">#{row.id}</span></td>
                <td>{row.viewers}</td><td>{row.tickets.toLocaleString()}</td>
                <td>{row.blocked ? <span className="text-warn">{t('walletRecovery.blocked')}</span> : (
                  <button type="button" className="qr-btn" disabled={busy || row.tickets === 0} onClick={() => void recover(row)}>{t(row.tickets === 0 ? 'walletRecovery.none' : 'walletRecovery.apply')}</button>
                )}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
