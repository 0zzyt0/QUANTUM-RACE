import { lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { Toasts } from './components/Toasts';
import { CommandCenter } from './pages/CommandCenter';
import { SimpleGiveaway } from './pages/SimpleGiveaway';
import { CoinGame } from './pages/CoinGame';
import { QuizGame } from './pages/QuizGame';
import { Pilots } from './pages/sections/Pilots';
import { SubRewards } from './pages/sections/SubRewards';
import { SettingsHub } from './pages/sections/SettingsHub';
import { BackupAudit } from './pages/sections/BackupAudit';
import { useUi, type Route } from './lib/store';
import { api } from './lib/api';
import { liveAudio } from './lib/audioPlayer';
import type { AppInfo } from '../../shared/ipc';
import { syncLanguageToMain, type Language } from './i18n';

// Three.js is only loaded when «Quantum Race» (the race game) is opened.
const RaceDirector = lazy(() =>
  import('./pages/RaceDirector').then((m) => ({ default: m.RaceDirector })),
);

function Page({ route }: { route: Route }) {
  switch (route) {
    case 'commandCenter':
      return <CommandCenter />;
    case 'giveaway':
      return <SimpleGiveaway />;
    case 'coin':
      return <CoinGame />;
    case 'race':
      return (
        <Suspense fallback={null}>
          <RaceDirector />
        </Suspense>
      );
    case 'quiz':
      return <QuizGame />;
    case 'pilots':
      return <Pilots />;
    case 'subRewards':
      return <SubRewards />;
    case 'settings':
      return <SettingsHub />;
    case 'backup':
      return <BackupAudit />;
  }
}

export function App() {
  const { t, i18n } = useTranslation();
  const { route, mode, motion, theme, setMode, setVersion, refresh } = useUi();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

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
  useEffect(() => {
    liveAudio.reset();
  }, [mode]);
  useEffect(() => {
    const activate = () => {
      if (liveAudio.preferred && !liveAudio.active) {
        void liveAudio.enable(false).catch((error) => console.warn('QR audio activation', error));
      }
    };
    document.addEventListener('pointerdown', activate);
    document.addEventListener('keydown', activate);
    return () => {
      document.removeEventListener('pointerdown', activate);
      document.removeEventListener('keydown', activate);
      liveAudio.disable(false);
    };
  }, []);
  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest('button');
      if (button && !button.disabled && button.getAttribute('aria-disabled') !== 'true') {
        liveAudio.interaction('ui.click');
      }
    };
    document.addEventListener('click', click);
    const unsubscribe = useUi.subscribe((next, prev) => {
      if (next.route !== prev.route) liveAudio.interaction('ui.navigate');
      const toast = next.toasts.at(-1);
      if (toast && !prev.toasts.some((old) => old.id === toast.id)) {
        liveAudio.interaction(toast.kind === 'ok' ? 'ui.success' : 'ui.error');
      }
    });
    return () => {
      document.removeEventListener('click', click);
      unsubscribe();
    };
  }, []);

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
