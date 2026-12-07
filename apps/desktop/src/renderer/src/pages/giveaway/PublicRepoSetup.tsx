/**
 * QR-045: one-time set-up of the public verification repository
 * (QUANTUM-RACE-PUBLIC-DRAWS). The token goes straight to the main process,
 * which checks it and seals it with the OS credential store; it is never shown again.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Globe, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import { Panel } from '../../components/Panel';
import { api, ApiError } from '../../lib/api';
import { useApi } from '../../lib/useApi';
import { useUi } from '../../lib/store';
import { dateTime } from '../../lib/format';
import type { PublicDrawsInfoDto } from '../../../../shared/ipc';

export function PublicRepoSetup({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const toast = useUi((s) => s.toast);
  const { data, reload } = useApi<PublicDrawsInfoDto>('publicDraws.info', {});
  const [owner, setOwner] = useState('0zzyt0');
  const [repo, setRepo] = useState('QUANTUM-RACE-PUBLIC-DRAWS');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (
    method: 'publicDraws.configure' | 'publicDraws.check' | 'publicDraws.clear',
  ) => {
    setBusy(true);
    try {
      const r =
        method === 'publicDraws.configure'
          ? await api<PublicDrawsInfoDto>(method, { owner, repo, token: token.trim() })
          : await api<PublicDrawsInfoDto>(method, {});
      if (r.lastError)
        toast('error', t(`gw.public.reason.${r.lastError}`, { defaultValue: r.lastError }));
      else toast('ok', t(method === 'publicDraws.clear' ? 'gw.public.cleared' : 'gw.public.saved'));
      void reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CANCELLED') return;
      const reason = e instanceof ApiError ? e.message.replace(/^public repository: /, '') : '';
      toast(
        'error',
        e instanceof ApiError && e.code === 'PUBLICATION_FAILED'
          ? t(`gw.public.reason.${reason}`, { defaultValue: t('errors.PUBLICATION_FAILED') })
          : t(`errors.${e instanceof ApiError ? e.code : 'INTERNAL'}`),
      );
    } finally {
      // Review G6: the typed token never stays in the form, whatever happened.
      setToken('');
      setBusy(false);
    }
  };

  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Globe size={14} /> {t('gw.public.title')}
        </span>
      }
      subtitle={t('gw.public.intro')}
    >
      {data?.configured ? (
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <span className="flex items-center gap-1.5 text-ok">
            <CheckCircle2 size={15} /> {data.fullName}
          </span>
          {data.verifiedAt && (
            <span className="text-ink-faint">
              {t('gw.public.checked', { at: dateTime(data.verifiedAt) })}
            </span>
          )}
          {data.writeProbe === 'ok' && (
            <span className="text-ink-faint">{t('gw.public.probeOk')}</span>
          )}
          {data.writeProbe === 'skipped' && (
            <span className="text-warn">{t('gw.public.probeSkipped')}</span>
          )}
          {(data.otherWritable ?? 0) > 0 && (
            <span className="text-warn">
              {t('gw.public.broadToken', { count: data.otherWritable ?? 0 })}
            </span>
          )}
          {data.lastError && (
            <span className="text-crit">
              {t(`gw.public.reason.${data.lastError}`, { defaultValue: data.lastError })}
            </span>
          )}
          <button
            type="button"
            className="qr-btn"
            disabled={busy}
            onClick={() => void run('publicDraws.check')}
          >
            <RefreshCw size={14} /> {t('gw.public.check')}
          </button>
          <button
            type="button"
            className="qr-btn qr-btn-danger"
            disabled={busy}
            onClick={() => void run('publicDraws.clear')}
          >
            <Trash2 size={14} /> {t('gw.public.clear')}
          </button>
        </div>
      ) : (
        <p className="mb-3 text-[12.5px] text-warn">{t('gw.public.missing')}</p>
      )}
      {(!data?.configured || !compact) && (
        <div className="mt-3 grid gap-3">
          {!data?.secureStorage && (
            <p className="text-[12.5px] text-crit">{t('gw.public.noSecureStorage')}</p>
          )}
          <div className="grid gap-3 md:grid-cols-3">
            <label className="flex flex-col gap-1 text-[12px] text-ink-dim">
              {t('gw.public.owner')}
              <input
                className="qr-input"
                value={owner}
                maxLength={39}
                onChange={(e) => setOwner(e.target.value.trim())}
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-dim">
              {t('gw.public.repo')}
              <input
                className="qr-input"
                value={repo}
                maxLength={100}
                onChange={(e) => setRepo(e.target.value.trim())}
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-dim">
              {t('gw.public.token')}
              <input
                className="qr-input"
                type="password"
                autoComplete="off"
                value={token}
                placeholder="github_pat_…"
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
          </div>
          <ol className="list-decimal space-y-0.5 pl-5 text-[12px] text-ink-dim">
            {[1, 2, 3, 4].map((n) => (
              <li key={n}>{t(`gw.public.howto.${n}`, { repo })}</li>
            ))}
          </ol>
          <button
            type="button"
            className="qr-btn qr-btn-violet w-fit"
            disabled={busy || !token.trim().startsWith('github_pat_') || !data?.secureStorage}
            onClick={() => void run('publicDraws.configure')}
          >
            <KeyRound size={14} /> {t('gw.public.save')}
          </button>
          <p className="text-[11.5px] text-ink-faint">{t('gw.public.privacy')}</p>
        </div>
      )}
    </Panel>
  );
}
