import { useTranslation } from 'react-i18next';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { NAV_GROUPS } from '../nav';
import { useUi } from '../lib/store';
import { Logo } from './Logo';

export function Sidebar() {
  const { t } = useTranslation();
  const { route, go, collapsed, toggleCollapsed, version } = useUi();

  return (
    <aside
      className={`relative z-10 flex h-full shrink-0 flex-col border-r border-cyan/10 bg-deck/80 backdrop-blur-md transition-[width] duration-200 ${collapsed ? 'w-[68px]' : 'w-[264px]'}`}
    >
      <div className="flex h-[72px] items-center gap-3 px-4">
        <Logo size={36} />
        {!collapsed && (
          <div className="min-w-0">
            <div className="qr-title qr-glow text-[15px] font-bold text-cyan">{t('app.title')}</div>
            <div className="truncate text-[11px] tracking-wide text-ink-dim">
              {t('app.subtitle')}
            </div>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-2" aria-label="main">
        {NAV_GROUPS.map(({ group, items }) => (
          <div key={group} className="mb-2">
            {collapsed ? (
              <div className="mx-3 my-2 border-t border-cyan/10" />
            ) : (
              <div className="px-3 pb-1 pt-2 text-[10.5px] uppercase tracking-[0.16em] text-ink-faint">
                {t(`nav.groups.${group}`)}
              </div>
            )}
            {items.map(({ route: r, icon: Icon, phase }) => {
              const active = r === route;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => go(r)}
                  title={collapsed ? t(`nav.${r}`) : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={`qr-nav group relative mb-0.5 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[13.5px] transition-colors ${
                    active ? 'bg-cyan/12 text-ink' : 'text-ink-dim hover:bg-cyan/6 hover:text-ink'
                  }`}
                >
                  {active && (
                    <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-cyan shadow-[0_0_12px_#00D9FF]" />
                  )}
                  <Icon
                    size={18}
                    className={active ? 'text-cyan' : phase ? 'text-ink-faint' : ''}
                  />
                  {!collapsed && (
                    <>
                      <span className={`truncate ${phase ? 'opacity-70' : ''}`}>
                        {t(`nav.${r}`)}
                      </span>
                      {phase && (
                        <span className="qr-num ml-auto rounded border border-ink-faint/40 px-1.5 text-[10px] text-ink-faint">
                          F{phase}
                        </span>
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-cyan/10 p-2">
        <button
          type="button"
          onClick={toggleCollapsed}
          className="qr-nav flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[12px] text-ink-faint hover:text-ink"
          aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
        >
          {collapsed ? <ChevronsRight size={18} /> : <ChevronsLeft size={18} />}
          {!collapsed && <span className="qr-num">v{version}</span>}
        </button>
      </div>
    </aside>
  );
}
