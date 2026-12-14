import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { NAV, type DockPosition, type Route } from '../nav';

interface Props {
  route: Route;
  position: DockPosition;
  onNavigate: (route: Route) => void;
}

/** Icon-only cockpit dock. Labels appear on hover or keyboard focus as floating HUD tooltips. */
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
            return (
              <button
                key={r}
                type="button"
                className={`suit-dock-btn${active ? ' is-active' : ''}`}
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(r)}
              >
                <Icon size={21} strokeWidth={1.65} aria-hidden />
                <span className="suit-dock-indicator" aria-hidden />
                <span className="suit-tip" role="tooltip">
                  {label}
                </span>
              </button>
            );
          })}
        </Fragment>
      ))}
    </nav>
  );
}
