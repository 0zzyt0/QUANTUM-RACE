import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  StatusBadge,
  ViewTransition,
  formatMadridClock,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import './i18n';
import { BootScreen } from './components/BootScreen';
import { Dock } from './components/Dock';
import { CoinPage } from './pages/CoinPage';
import { DataHackPage } from './pages/DataHackPage';
import { Home } from './pages/Home';
import { MiningPage } from './pages/MiningPage';
import { ObsOverlayPage } from './pages/ObsOverlayPage';
import { Placeholder } from './pages/Placeholder';
import { QuizPage } from './pages/QuizPage';
import { RacePage } from './pages/RacePage';
import { SettingsPage } from './pages/SettingsPage';
import { appIpc, isIpcError, type AppStatus, type IpcError } from './ipc';
import { NAV, loadDockPosition, saveDockPosition, type DockPosition, type Route } from './nav';

const MIN_BOOT_MS = 1600;

export function App() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [booted, setBooted] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<IpcError | null>(null);
  const [route, setRoute] = useState<Route>('home');
  const [dock, setDock] = useState<DockPosition>(loadDockPosition);
  const [now, setNow] = useState(() => new Date());

  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const poll = useCallback(() => {
    const started = Date.now();
    let alive = true;
    const tick = () => {
      appIpc
        .getStatus()
        .then((s) => {
          if (!alive) return;
          setStatus(s);
          if (s.database === 'opening') setTimeout(tick, 200);
          else if (s.database === 'ready')
            setTimeout(
              () => alive && setBooted(true),
              Math.max(0, MIN_BOOT_MS - (Date.now() - started)),
            );
        })
        .catch(() => alive && setTimeout(tick, 500));
    };
    tick();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => poll(), [poll, retryNonce]);

  const handleBootRetry = useCallback(() => {
    if (retrying) return;
    setRetrying(true);
    setRetryError(null);
    appIpc
      .retryOpen()
      .then(() => {
        setStatus((prev) => (prev ? { ...prev, database: 'opening', databaseError: null } : prev));
        setRetrying(false);
        setRetryNonce((n) => n + 1);
      })
      .catch((err: unknown) => {
        setRetrying(false);
        setRetryError(
          isIpcError(err) ? err : { code: 'IPC_ERROR', message: t('boot.retryFailed') },
        );
      });
  }, [retrying, t]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const ActiveIcon = useMemo(() => {
    for (const group of NAV) {
      const hit = group.find((item) => item.route === route);
      if (hit) return hit.icon;
    }
    return null;
  }, [route]);

  const changeDock = (p: DockPosition) => {
    setDock(p);
    saveDockPosition(p);
  };

  if (!booted) {
    return (
      <BootScreen
        status={status}
        onRetry={handleBootRetry}
        retrying={retrying}
        retryError={retryError}
      />
    );
  }

  return (
    <div className={`suit-shell suit-shell-${dock}`}>
      <div className="suit-backdrop" aria-hidden />
      <header className="suit-topbar">
        <div className="suit-topbar-brand">
          <img src="/quantum-play.png" alt="" className="suit-topbar-emblem" />
          <span className="suit-title suit-topbar-title">{t('app.title')}</span>
        </div>
        <div className="suit-topbar-section">
          {ActiveIcon && <ActiveIcon size={14} aria-hidden />}
          <span className="suit-title">{t(`nav.${route}`)}</span>
        </div>
        <div className="suit-topbar-right">
          <span className="suit-topbar-clock suit-num" aria-label={t('app.clock')}>
            <span className="suit-topbar-tz" aria-hidden>
              MAD
            </span>
            {formatMadridClock(now, locale)}
          </span>
          {status && (
            <StatusBadge status={status.environment} showLed pulse>
              {t(`app.${status.environment}`)}
            </StatusBadge>
          )}
        </div>
      </header>
      <main className="suit-main">
        <ViewTransition viewKey={route}>
          {route === 'home' ? (
            <Home onOpenSettings={() => setRoute('settings')} onOpenObs={() => setRoute('obs')} />
          ) : route === 'coin' ? (
            <CoinPage onOpenObs={() => setRoute('obs')} />
          ) : route === 'quiz' ? (
            <QuizPage onOpenObs={() => setRoute('obs')} />
          ) : route === 'race' ? (
            <RacePage onOpenObs={() => setRoute('obs')} />
          ) : route === 'mining' ? (
            <MiningPage onOpenObs={() => setRoute('obs')} />
          ) : route === 'datahack' ? (
            <DataHackPage onOpenObs={() => setRoute('obs')} />
          ) : route === 'obs' ? (
            <ObsOverlayPage />
          ) : route === 'settings' ? (
            <SettingsPage dock={dock} onDock={changeDock} status={status} />
          ) : (
            <Placeholder route={route} />
          )}
        </ViewTransition>
      </main>
      <Dock route={route} position={dock} onNavigate={setRoute} />
    </div>
  );
}
