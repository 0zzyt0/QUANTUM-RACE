import { useTranslation } from 'react-i18next';
import { Globe, PanelBottom, PanelLeft, PanelRight } from 'lucide-react';
import {
  SegmentedControl,
  StatusBadge,
  SuitPanel,
  type SegmentedOption,
} from '@quantum-race/suit-ui';
import { setLanguage, type Language } from '../i18n';
import type { DockPosition } from '../nav';
import type { AppStatus } from '../ipc';
import { TwitchControlPanel } from '../components/TwitchControlPanel';

interface Props {
  dock: DockPosition;
  onDock: (p: DockPosition) => void;
  status: AppStatus | null;
}

export function SettingsPage({ dock, onDock, status }: Props) {
  const { t, i18n } = useTranslation();
  const currentLang: Language = i18n.language === 'en' ? 'en' : 'es';

  const dockOptions: SegmentedOption<DockPosition>[] = [
    { value: 'bottom', label: t('settings.bottom'), icon: PanelBottom },
    { value: 'left', label: t('settings.left'), icon: PanelLeft },
    { value: 'right', label: t('settings.right'), icon: PanelRight },
  ];

  const langOptions: SegmentedOption<Language>[] = [
    { value: 'es', label: 'Español', icon: Globe },
    { value: 'en', label: 'English', icon: Globe },
  ];

  return (
    <div className="suit-grid">
      <SuitPanel title={t('settings.twitch')} code="TWCH-01" tone="violet" className="suit-span-2">
        <TwitchControlPanel appStatus={status} />
      </SuitPanel>

      <SuitPanel title={t('settings.dock')} code="UI-02" tone="cyan">
        <p className="suit-panel-desc">{t('settings.dockHint')}</p>
        <SegmentedControl
          value={dock}
          options={dockOptions}
          onChange={onDock}
          ariaLabel={t('settings.dock')}
        />
      </SuitPanel>

      <SuitPanel title={t('settings.language')} code="LOC-03" tone="violet">
        <p className="suit-panel-desc">{t('settings.languageHint')}</p>
        <SegmentedControl
          value={currentLang}
          options={langOptions}
          onChange={setLanguage}
          ariaLabel={t('settings.language')}
        />
      </SuitPanel>

      <SuitPanel title={t('settings.data')} code="SYS-04" tone="emerald" className="suit-span-2">
        <dl className="suit-dl">
          <dt>{t('settings.environment')}</dt>
          <dd>
            {status ? (
              <StatusBadge status={status.environment} showLed>
                {t(`app.${status.environment}`)}
              </StatusBadge>
            ) : (
              '—'
            )}
          </dd>
          <dt>{t('settings.version')}</dt>
          <dd className="suit-num">{status?.version ?? '—'}</dd>
          <dt>{t('settings.migrations')}</dt>
          <dd className="suit-num">{status?.appliedMigrations.length ?? 0}</dd>
        </dl>
      </SuitPanel>
    </div>
  );
}
