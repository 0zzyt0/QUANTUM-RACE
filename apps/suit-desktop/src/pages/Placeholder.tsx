import { useTranslation } from 'react-i18next';
import {
  Binary,
  BrainCircuit,
  Coins,
  Gem,
  MonitorPlay,
  Rocket,
  type LucideIcon,
} from 'lucide-react';
import { EmptyState, StatusBadge, SuitPanel, type SuitTone } from '@quantum-race/suit-ui';
import { HangarPreviewPanel } from '../components/HangarPreviewPanel';
import type { Route } from '../nav';

interface ModuleMeta {
  code: string;
  owner: string;
  tone: SuitTone;
  icon: LucideIcon;
  commands: readonly string[];
}

const MODULES: Partial<Record<Route, ModuleMeta>> = {
  coin: {
    code: 'GAME-01',
    owner: 'Claude',
    tone: 'amber',
    icon: Coins,
    commands: ['!unirse', '!cara', '!cruz'],
  },
  quiz: {
    code: 'GAME-02',
    owner: 'Claude',
    tone: 'cyan',
    icon: BrainCircuit,
    commands: ['!unirse', '!A', '!B', '!C', '!D'],
  },
  race: {
    code: 'GAME-03',
    owner: 'Claude',
    tone: 'violet',
    icon: Rocket,
    commands: ['!unirse', '!turbo', '!hangar', '!nave'],
  },
  mining: {
    code: 'GAME-04',
    owner: 'ChatGPT',
    tone: 'emerald',
    icon: Gem,
    commands: ['!unirse', '!1', '!2', '!3', '!4', '!5', '!6'],
  },
  datahack: {
    code: 'GAME-05',
    owner: 'ChatGPT',
    tone: 'crimson',
    icon: Binary,
    commands: ['!unirse', '!hack', '!letra'],
  },
  obs: {
    code: 'OBS-06',
    owner: 'ChatGPT',
    tone: 'cyan',
    icon: MonitorPlay,
    commands: ['/overlay/ranking', '/overlay/alerts', '/overlay/banner'],
  },
};

/** Minigame and OBS briefing panels (plus live Hangar bay preview under Quantum Race). */
export function Placeholder({ route }: { route: Route }) {
  const { t } = useTranslation();
  const meta = MODULES[route];
  const body = route === 'obs' ? t('obs.pending') : t(`game.${route}`);

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t(`nav.${route}`)}
        code={meta?.code ?? 'MOD'}
        tone={meta?.tone ?? 'cyan'}
        className="suit-span-2"
        actions={<StatusBadge status="standby">{t('game.pending')}</StatusBadge>}
      >
        <EmptyState
          icon={meta?.icon}
          title={t(`nav.${route}`)}
          description={body}
          meta={`${t('game.owner')}: ${meta?.owner ?? '—'} · ${t('game.visualsOwner')}: Gemini`}
        />
        {meta && meta.commands.length > 0 && (
          <div className="suit-cmd-strip">
            <span className="suit-cmd-label">{t('game.interface')}</span>
            <div className="suit-cmd-list">
              {meta.commands.map((cmd) => (
                <code key={cmd} className="suit-cmd-chip suit-num">
                  {cmd}
                </code>
              ))}
            </div>
          </div>
        )}
      </SuitPanel>
      {route === 'race' && <HangarPreviewPanel />}
    </div>
  );
}
