import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { NAV, type DockPosition, type Route } from '../nav';

interface Props {
  route: Route;
  position: DockPosition;
  onNavigate: (route: Route) => void;
}

/** Cockpit dock with always-visible text labels so every module (including OBS) is scannable. */
export function Dock({ route, position, onNavigate }: Props) {
  const { t } = useTranslation();
  const vertical = position !== 'bottom';
  return (
    <nav className={`suit-dock suit-dock-${position}`} aria-label="SUIT">
      {NAV.map((group, gi) => (
        <Fragment key={gi}>
          {gi > 0 && (
            <span className={vertical ? 'suit-dock-sep-v' : 'suit-dock-sep'} aria-hidden />
          )}
          {group.map(({ route: r, icon: Icon }) => {
            const label = t(`nav.${r}`);
            const active = r === route;
            const isObs = r === 'obs';
            return (
              <button
                key={r}
                type="button"
                className={`suit-dock-btn${active ? ' is-active' : ''}${isObs ? ' is-obs-entry' : ''}`}
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                title={label}
                onClick={() => onNavigate(r)}
              >
                <Icon size={19} strokeWidth={1.75} aria-hidden />
                <span className="suit-dock-label">{label}</span>
                <span className="suit-dock-indicator" aria-hidden />
              </button>
            );
          })}
        </Fragment>
      ))}
    </nav>
  );
}
