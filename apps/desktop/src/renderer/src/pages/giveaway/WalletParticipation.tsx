import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Panel } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';

interface Entry {
  userId: number;
  twitchUserId: string;
  login: string;
  available: number;
  reserved: number;
  blocked: boolean;
}

interface ParticipationView {
  seasonId: number;
  state: string;
  closesAt: number;
  paused: boolean;
  rows: Entry[];
}

/** Explicit wallet transfers; server remains authoritative at cutoff. */
export function WalletParticipation({
  seasonId,
  mode,
}: {
  seasonId: number;
  mode: 'demo' | 'production';
}) {
  const { t } = useTranslation();
  const act = useAction();
  const { data, error, reload } = useApi<ParticipationView>(
    'wallet.participationView',
    { seasonId },
    { pollMs: 2000 },
  );
  const [selected, setSelected] = useState('');
  const [amount, setAmount] = useState(1);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const row = data?.rows.find((u) => String(u.userId) === selected);
  const editable =
    data?.seasonId === seasonId && data.state === 'OPEN' && Date.now() < data.closesAt;
  const valid = Number.isSafeInteger(amount) && amount > 0;
  const execute = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      reload();
    } finally {
      setBusy(false);
    }
  };
  const move = (direction: 'reserve' | 'release') => {
    if (!row || !editable || !valid) return;
    void execute(() =>
      act('wallet.participationMove', {
        mode,
        userId: row.userId,
        twitchUserId: row.twitchUserId,
        seasonId,
        count: amount,
        direction,
      }),
    );
  };
  return (
    <Panel title={t('walletParticipation.title')}>
      {error && (
        <p role="alert" className="text-crit">
          {t('walletParticipation.unavailable')}
        </p>
      )}
      <p className="mb-3 text-ink-dim">{t('walletParticipation.help')}</p>
      {data && data.seasonId === seasonId && (
        <>
          <p role="status" className="mb-3">
            {t(
              editable
                ? data.paused
                  ? 'walletParticipation.paused'
                  : 'walletParticipation.open'
                : 'walletParticipation.frozen',
            )}
          </p>
          <fieldset disabled={busy || !!error} className="grid gap-3">
            <button
              type="button"
              className="qr-btn"
              disabled={!editable}
              onClick={() =>
                void execute(() =>
                  act('wallet.participationControl', { mode, seasonId, paused: !data.paused }),
                )
              }
            >
              {t(data.paused ? 'walletParticipation.resume' : 'walletParticipation.pause')}
            </button>
            <label>
              {t('walletParticipation.search')}
              <input
                className="qr-input"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    <th>{t('walletParticipation.viewer')}</th>
                    <th>{t('walletParticipation.available')}</th>
                    <th>{t('walletParticipation.reserved')}</th>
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
                              name="walletParticipant"
                              checked={selected === String(u.userId)}
                              onChange={() => setSelected(String(u.userId))}
                            />
                            {u.login}
                            {u.blocked ? ' ⛔' : ''}
                          </label>
                        </td>
                        <td>{u.available.toLocaleString()}</td>
                        <td>{u.reserved.toLocaleString()}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {row && (
              <div className="flex flex-wrap items-end gap-2">
                <label>
                  {t('walletParticipation.amount')}
                  <input
                    className="qr-input"
                    type="number"
                    min={1}
                    max={Number.MAX_SAFE_INTEGER}
                    value={amount}
                    onChange={(e) => setAmount(Number(e.target.value))}
                  />
                </label>
                <button
                  type="button"
                  className="qr-btn"
                  disabled={
                    !editable || !valid || data.paused || row.blocked || amount > row.available
                  }
                  onClick={() => move('reserve')}
                >
                  {t('walletParticipation.reserve')}
                </button>
                <button
                  type="button"
                  className="qr-btn"
                  disabled={!editable || !valid || amount > row.reserved}
                  onClick={() => move('release')}
                >
                  {t('walletParticipation.release')}
                </button>
              </div>
            )}
          </fieldset>
        </>
      )}
    </Panel>
  );
}
