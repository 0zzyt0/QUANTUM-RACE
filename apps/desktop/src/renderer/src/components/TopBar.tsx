import { useTranslation } from 'react-i18next';
import { Radio, Database } from 'lucide-react';
import { useUi } from '../lib/store';
import { useApi } from '../lib/useApi';
import type { SeasonDto } from '../../../shared/ipc';

export function TopBar() {
  const { t } = useTranslation();
  const { route, mode } = useUi();
  const { data: season } = useApi<SeasonDto | null>('season.current', {}, { pollMs: 10_000 });

  return (
    <header className="relative z-10 flex h-[72px] shrink-0 items-center gap-6 border-b border-cyan/10 px-8">
      <h1 className="qr-title text-[18px] font-bold text-ink">{t(`nav.${route}`)}</h1>
      <div className="ml-auto flex items-center gap-5 text-[12.5px] text-ink-dim">
        <span className="flex items-center gap-2">
          <Radio size={15} className="text-ink-faint" />
          {t('status.twitchOffline')}
        </span>
        <span className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${season?.state === 'OPEN' ? 'qr-pulse bg-ok' : 'bg-ink-faint'}`}
          />
          {season ? t('status.season', { name: season.name }) : t('status.noSeason')}
        </span>
        <span
          className={`qr-title flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10.5px] font-bold ${
            mode === 'demo' ? 'border-warn/60 bg-warn/10 text-warn' : 'border-ok/40 bg-ok/8 text-ok'
          }`}
        >
          <Database size={12} />
          {t(`status.mode.${mode}`)}
        </span>
      </div>
    </header>
  );
}
