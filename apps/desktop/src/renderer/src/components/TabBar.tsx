/** QR-049: inner tabs of a merged section; the choice is remembered per section. */
import type { LucideIcon } from 'lucide-react';
import { useUi, type Route } from '../lib/store';

export interface TabDef<K extends string> {
  key: K;
  label: string;
  icon: LucideIcon;
  /** Roadmap phase when the tab is not built yet. */
  phase?: number;
}

export function useSectionTab<K extends string>(route: Route, keys: readonly K[]): K {
  const tab = useUi((s) => s.tabs[route]);
  return keys.includes(tab as K) ? (tab as K) : keys[0]!;
}

export function TabBar<K extends string>({
  route,
  tabs,
  active,
  children,
}: {
  route: Route;
  tabs: Array<TabDef<K>>;
  active: K;
  /** Extra controls aligned to the right of the tabs. */
  children?: React.ReactNode;
}) {
  const setTab = useUi((s) => s.setTab);
  return (
    <div className="flex flex-wrap items-center gap-2" role="tablist">
      {tabs.map(({ key, label, icon: Icon, phase }) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={active === key}
          onClick={() => setTab(route, key)}
          className={`flex items-center gap-2 rounded border px-3 py-1.5 text-[13px] ${
            active === key
              ? 'border-cyan/60 bg-cyan/10 text-cyan'
              : 'border-cyan/15 text-ink-dim hover:text-ink'
          }`}
        >
          <Icon size={15} /> {label}
          {phase && (
            <span className="qr-num rounded border border-ink-faint/40 px-1 text-[10px] text-ink-faint">
              F{phase}
            </span>
          )}
        </button>
      ))}
      {children}
    </div>
  );
}
