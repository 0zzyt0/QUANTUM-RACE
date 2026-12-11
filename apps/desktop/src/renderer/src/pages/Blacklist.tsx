import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Panel } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';

type Row = { login: string; twitchUserId: string | null; at: number };

export function Blacklist() {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  const act = useAction();
  const { data } = useApi<{ mode: typeof mode; rows: Row[] }>('blacklist.get');
  const [login, setLogin] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (name: string, blocked: boolean, twitchUserId?: string) => {
    setBusy(true);
    try {
      const r = await act('blacklist.set', { login: name, blocked, mode, twitchUserId });
      if (r && blocked) setLogin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t('blacklist.title')}>
      <p className="text-ink-dim">{t('blacklist.help')}</p>
      <fieldset disabled={busy || data?.mode !== mode} className="mt-4 grid gap-3">
        <div className="flex gap-2">
          <input
            className="qr-input flex-1"
            placeholder={t('blacklist.login')}
            maxLength={26}
            value={login}
            onChange={(e) => setLogin(e.target.value)}
          />
          <button
            type="button"
            className="qr-btn qr-btn-danger"
            disabled={!/^@?[a-zA-Z0-9_]{1,25}$/.test(login.trim())}
            onClick={() => void run(login, true)}
          >
            {t('blacklist.block')}
          </button>
        </div>
        {data?.mode === mode &&
          data.rows.map((r) => (
            <div
              key={r.twitchUserId ?? r.login}
              className="flex items-center justify-between gap-3"
            >
              <span>
                @{r.login}{' '}
                {r.twitchUserId && <small className="text-ink-faint">{r.twitchUserId}</small>}
              </span>
              <button
                type="button"
                className="qr-btn"
                onClick={() => void run(r.login, false, r.twitchUserId ?? undefined)}
              >
                {t('blacklist.unblock')}
              </button>
            </div>
          ))}
      </fieldset>
    </Panel>
  );
}
