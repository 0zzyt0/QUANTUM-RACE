import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Panel } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';

interface RedemptionView {
  version: number;
  rate: number;
  unified: boolean;
  rows: Array<{
    userId: number;
    twitchUserId: string;
    login: string;
    qp: number;
    tickets: number;
    blocked: boolean;
  }>;
}

export function WalletRedemption({ mode }: { mode: 'demo' | 'production' }) {
  const { t } = useTranslation();
  const act = useAction();
  const { data, reload } = useApi<RedemptionView>('wallet.redemptionView', {}, { pollMs: 2000 });
  const [selected, setSelected] = useState('');
  const [count, setCount] = useState(1);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const row = data?.rows.find((u) => String(u.userId) === selected);
  const cost = count * (data?.rate ?? 0);
  const valid =
    !!data?.unified &&
    !!row &&
    !row.blocked &&
    Number.isSafeInteger(count) &&
    count >= 1 &&
    count <= 1000 &&
    Number.isSafeInteger(cost) &&
    cost > 0 &&
    cost <= row.qp;
  const redeem = async () => {
    if (!data || !row || !valid || busy) return;
    setBusy(true);
    try {
      await act('wallet.redeem', {
        mode,
        userId: row.userId,
        twitchUserId: row.twitchUserId,
        count,
        ruleVersion: data.version,
        rate: data.rate,
      });
      reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t('walletRedeem.title')}>
      <p className="mb-3 text-ink-dim">{t('walletRedeem.help')}</p>
      {data && !data.unified && <p className="text-warn">{t('walletRedeem.unifyFirst')}</p>}
      {data && (
        <fieldset disabled={busy || !data.unified} className="grid gap-3">
          <label>
            {t('walletParticipation.search')}
            <input
              className="qr-input"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
          <div className="max-h-64 overflow-auto">
            <table className="qr-table">
              <thead>
                <tr>
                  <th>{t('walletParticipation.viewer')}</th>
                  <th>QP</th>
                  <th>Tickets</th>
                </tr>
              </thead>
              <tbody>
                {data.rows
                  .filter((u) => u.login.toLowerCase().includes(filter.trim().toLowerCase()))
                  .map((u) => (
                    <tr key={u.userId}>
                      <td>
                        <label className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="walletRedeemer"
                            checked={selected === String(u.userId)}
                            onChange={() => setSelected(String(u.userId))}
                          />
                          {u.login}
                          {u.blocked ? ' ⛔' : ''}
                        </label>
                      </td>
                      <td>{u.qp.toLocaleString()}</td>
                      <td>{u.tickets.toLocaleString()}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <label>
            {t('walletRedeem.quantity')}
            <input
              className="qr-input"
              type="number"
              min={1}
              max={1000}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            />
          </label>
          <p>
            {t('walletRedeem.cost', {
              qp: Number.isSafeInteger(cost) ? cost.toLocaleString() : '—',
            })}
          </p>
          <button type="button" className="qr-btn" disabled={!valid} onClick={() => void redeem()}>
            {t('walletRedeem.apply')}
          </button>
        </fieldset>
      )}
    </Panel>
  );
}
