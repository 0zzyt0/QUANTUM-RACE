import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EarningDto } from '../../../shared/ipc';
import { useAction, useApi } from '../lib/useApi';
import { Panel } from './Panel';

export function EarningControls() {
  const { t } = useTranslation();
  const act = useAction();
  const { data, error, reload } = useApi<EarningDto>('earning.get', {}, { pollMs: 2000 });
  const [busy, setBusy] = useState(false);

  const toggle = async (kind: keyof EarningDto, enabled: boolean) => {
    setBusy(true);
    try {
      await act<EarningDto>('earning.set', { kind, enabled });
      reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="col-span-12" title={t('earning.title')} subtitle={t('earning.help')}>
      {error && (
        <p role="alert" className="text-warn">
          {t('earning.unavailable')}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {(['tickets', 'qp'] as const).map((kind) => {
          const enabled = data?.[kind] === true;
          return (
            <div
              key={kind}
              className="flex items-center justify-between rounded-lg border border-cyan/25 p-4"
            >
              <div>
                <p className="font-semibold">{t(`earning.${kind}`)}</p>
                <p className={enabled ? 'text-ok' : 'text-ink-dim'}>
                  {data && !error ? t(enabled ? 'earning.on' : 'earning.off') : '—'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label={t(`earning.${kind}`)}
                aria-checked={enabled}
                disabled={busy || !data || !!error}
                onClick={() => void toggle(kind, !enabled)}
                className={`relative h-8 w-16 shrink-0 rounded-full border transition-colors disabled:opacity-50 ${enabled ? 'border-ok bg-ok/30' : 'border-ink-faint bg-ink-faint/15'}`}
              >
                <span
                  className={`absolute top-1 left-1 h-6 w-6 rounded-full bg-white transition-transform ${enabled ? 'translate-x-8' : ''}`}
                />
              </button>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
