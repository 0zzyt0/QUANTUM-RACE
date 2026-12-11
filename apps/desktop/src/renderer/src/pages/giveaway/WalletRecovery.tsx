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
  const { data: legacy, reload: reloadLegacy } = useApi<
    Array<{
      id: number;
      name: string;
      state: string;
      committed: boolean;
      canMigrate: boolean;
      walletRules: boolean;
    }>
  >('wallet.legacyGiveaways', {}, { pollMs: 5000 });
  const [reason, setReason] = useState('');
  const migrate = async (id: number) => {
    setBusy(true);
    try {
      const result = await act('wallet.migrateLegacy', { seasonId: id, reason: reason.trim() });
      if (result) setReason('');
      reloadLegacy();
      reload();
    } finally {
      setBusy(false);
    }
  };
  const { data: config, reload: reloadConfig } = useApi<{ tickets: { unifiedQp?: boolean } }>(
    'config.get',
  );
  const unify = async () => {
    setBusy(true);
    try {
      await act('economy.enablePermanentQp', {});
      reloadConfig();
    } finally {
      setBusy(false);
    }
  };
  const recover = async (row: RecoveryRow) => {
    setBusy(true);
    try {
      await act('wallet.recoveryApply', {
        seasonId: row.id,
        expectedTickets: row.tickets,
        expectedDigest: row.digest,
      });
      reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t('walletRecovery.title')}>
      {config && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span>
            {t(config.tickets.unifiedQp ? 'walletRecovery.unified' : 'walletRecovery.unifyHelp')}
          </span>
          {!config.tickets.unifiedQp && (
            <button type="button" className="qr-btn" disabled={busy} onClick={() => void unify()}>
              {t('walletRecovery.unify')}
            </button>
          )}
        </div>
      )}
      <p className="mb-3 text-ink-dim">{t('walletRecovery.help')}</p>
      {legacy && legacy.some((row) => !row.walletRules) && (
        <div className="mb-4 grid gap-2">
          <h3 className="font-medium">{t('walletRecovery.legacyTitle')}</h3>
          <label>
            {t('walletRecovery.legacyReason')}
            <input
              className="qr-input"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {legacy
            .filter((row) => !row.walletRules)
            .map((row) => (
              <div key={row.id} className="flex flex-wrap items-center gap-3">
                <span>
                  {row.name} · #{row.id}
                </span>
                {row.canMigrate ? (
                  <button
                    type="button"
                    className="qr-btn qr-btn-danger"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() => void migrate(row.id)}
                  >
                    {t('walletRecovery.migrateLegacy')}
                  </button>
                ) : (
                  <span className="text-warn">{t('walletRecovery.legacyProtected')}</span>
                )}
              </div>
            ))}
        </div>
      )}
      {!data ? (
        <p>{t('app.loading')}</p>
      ) : data.length === 0 ? (
        <p>{t('walletRecovery.empty')}</p>
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="qr-table">
            <thead>
              <tr>
                <th>{t('walletRecovery.giveaway')}</th>
                <th>{t('walletRecovery.viewers')}</th>
                <th>{t('walletRecovery.tickets')}</th>
                <th>{t('walletRecovery.action')}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id}>
                  <td>
                    {row.name} <span className="text-ink-dim">#{row.id}</span>
                  </td>
                  <td>{row.viewers}</td>
                  <td>{row.tickets.toLocaleString()}</td>
                  <td>
                    {row.blocked ? (
                      <span className="text-warn">{t('walletRecovery.blocked')}</span>
                    ) : (
                      <button
                        type="button"
                        className="qr-btn"
                        disabled={busy || row.tickets === 0}
                        onClick={() => void recover(row)}
                      >
                        {t(row.tickets === 0 ? 'walletRecovery.none' : 'walletRecovery.apply')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
