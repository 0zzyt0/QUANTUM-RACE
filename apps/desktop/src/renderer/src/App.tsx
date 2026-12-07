import { lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { Toasts } from './components/Toasts';
import { CommandCenter } from './pages/CommandCenter';
import { Viewers } from './pages/Viewers';
import { QuantumPoints } from './pages/QuantumPoints';
import { Tickets } from './pages/Tickets';
import { Audit } from './pages/Audit';
import { Settings } from './pages/Settings';
import { SimpleGiveaway } from './pages/SimpleGiveaway';
import { Overlays } from './pages/Overlays';
import { Nova } from './pages/Nova';
import { Twitch } from './pages/Twitch';
import { CoinGame } from './pages/CoinGame';
import { Placeholder } from './pages/Placeholder';
import { NAV } from './nav';
import { useUi, type Route } from './lib/store';
import { api } from './lib/api';
import type { AppInfo } from '../../shared/ipc';
import { syncLanguageToMain, type Language } from './i18n';

// Three.js is only loaded when the Race Director is opened.
const RaceDirector = lazy(() =>
  import('./pages/RaceDirector').then((m) => ({ default: m.RaceDirector })),
);

function Page({ route }: { route: Route }) {
  switch (route) {
    case 'commandCenter':
      return <CommandCenter />;
    case 'coin':
      return <CoinGame />;
    case 'twitch':
      return <Twitch />;
    case 'viewers':
      return <Viewers />;
    case 'quantumPoints':
      return <QuantumPoints />;
    case 'tickets':
      return <Tickets />;
    case 'audit':
      return <Audit />;
    case 'settings':
      return <Settings />;
    case 'giveaway':
      return <SimpleGiveaway />;
    case 'overlays':
      return <Overlays />;
    case 'nova':
      return <Nova />;
    case 'raceDirector':
      return (
        <Suspense fallback={null}>
          <RaceDirector />
        </Suspense>
      );
    default:
      return <Placeholder route={route} phase={NAV.find((n) => n.route === route)?.phase ?? 9} />;
  }
}

export function App() {
  const { t, i18n } = useTranslation();
  const { route, mode, motion, setMode, setVersion, refresh } = useUi();

  useEffect(() => {
    document.documentElement.lang = i18n.language;
    syncLanguageToMain(i18n.language as Language);
    api<AppInfo>('app.info').then((info) => {
      setMode(info.mode);
      setVersion(info.version);
    });
  }, [i18n.language, setMode, setVersion]);

  // Mode switch → reload every view from the other database.
  useEffect(refresh, [mode, refresh]);

  return (
    <div className="relative flex h-full" data-motion={motion}>
      <div className="qr-backdrop" />
      <div className="qr-scan" />
      <Sidebar />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {mode === 'demo' && (
          <div className="flex items-center justify-center gap-2 border-b border-warn/40 bg-warn/12 px-4 py-1.5 text-[12px] font-semibold text-warn">
            <FlaskConical size={14} /> {t('app.demoBanner')}
          </div>
        )}
        <TopBar />
        <main className="flex-1 overflow-y-auto px-8 py-6">
          <Page route={route} />
        </main>
      </div>
      <Toasts />
    </div>
  );
}
