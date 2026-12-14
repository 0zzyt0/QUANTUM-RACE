import { useTranslation } from 'react-i18next';
import { Panel } from '../components/Panel';
import type { Route } from '../nav';

const OWNER: Partial<Record<Route, string>> = {
  coin: 'Claude',
  quiz: 'Claude',
  race: 'Claude',
  mining: 'ChatGPT',
  datahack: 'ChatGPT',
  obs: 'ChatGPT',
};

/** Minigame and OBS sections until their SQP tasks land. */
export function Placeholder({ route }: { route: Route }) {
  const { t } = useTranslation();
  const body = route === 'obs' ? t('obs.pending') : t(`game.${route}`);
  return (
    <Panel title={t(`nav.${route}`)}>
      <p>{body}</p>
      <p className="suit-empty">
        {t('game.pending')} · {t('game.owner')}: {OWNER[route] ?? '—'}
      </p>
    </Panel>
  );
}
