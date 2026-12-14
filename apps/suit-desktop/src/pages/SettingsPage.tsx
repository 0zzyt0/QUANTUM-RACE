import { useTranslation } from 'react-i18next';
import { PanelBottom, PanelLeft, PanelRight } from 'lucide-react';
import { Panel } from '../components/Panel';
import { setLanguage, type Language } from '../i18n';
import type { DockPosition } from '../nav';
import type { AppStatus } from '../ipc';

interface Props {
  dock: DockPosition;
  onDock: (p: DockPosition) => void;
  status: AppStatus | null;
}

const DOCKS = [
  ['bottom', PanelBottom],
  ['left', PanelLeft],
  ['right', PanelRight],
] as const;

export function SettingsPage({ dock, onDock, status }: Props) {
  const { t, i18n } = useTranslation();
  return (
    <div className="suit-grid">
      <Panel title={t('settings.dock')}>
        <div className="suit-choice" role="radiogroup" aria-label={t('settings.dock')}>
          {DOCKS.map(([p, Icon]) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={dock === p}
              className={`suit-btn${dock === p ? ' is-active' : ''}`}
              onClick={() => onDock(p)}
            >
              <Icon size={16} aria-hidden /> {t(`settings.${p}`)}
            </button>
          ))}
        </div>
      </Panel>
      <Panel title={t('settings.language')}>
        <div className="suit-choice" role="radiogroup" aria-label={t('settings.language')}>
          {(['es', 'en'] as Language[]).map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={i18n.language === l}
              className={`suit-btn${i18n.language === l ? ' is-active' : ''}`}
              onClick={() => setLanguage(l)}
            >
              {l === 'es' ? 'Español' : 'English'}
            </button>
          ))}
        </div>
      </Panel>
      <Panel title={t('settings.data')}>
        <dl className="suit-dl">
          <dt>{t('settings.environment')}</dt>
          <dd>{status ? t(`app.${status.environment}`) : '—'}</dd>
          <dt>{t('settings.version')}</dt>
          <dd className="qr-num">{status?.version ?? '—'}</dd>
          <dt>{t('settings.migrations')}</dt>
          <dd className="qr-num">{status?.appliedMigrations.length ?? 0}</dd>
        </dl>
      </Panel>
    </div>
  );
}
