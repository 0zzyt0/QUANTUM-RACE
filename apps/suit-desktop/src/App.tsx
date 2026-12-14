import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import './i18n';
import { BootScreen } from './components/BootScreen';
import { Dock } from './components/Dock';
import { Home } from './pages/Home';
import { Placeholder } from './pages/Placeholder';
import { SettingsPage } from './pages/SettingsPage';
import { appIpc, type AppStatus } from './ipc';
import { loadDockPosition, saveDockPosition, type DockPosition, type Route } from './nav';

const MIN_BOOT_MS = 1600;

export function App() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [booted, setBooted] = useState(false);
  const [route, setRoute] = useState<Route>('home');
  const [dock, setDock] = useState<DockPosition>(loadDockPosition);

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

  useEffect(poll, [poll]);

  const changeDock = (p: DockPosition) => {
    setDock(p);
    saveDockPosition(p);
  };

  if (!booted) return <BootScreen status={status} onRetry={() => window.location.reload()} />;

  return (
    <div className={`suit-shell suit-shell-${dock}`}>
      <div className="qr-backdrop" aria-hidden />
      <header className="suit-topbar">
        <img src="/quantum-play.png" alt="" className="suit-topbar-emblem" />
        <span className="qr-title suit-topbar-title">{t('app.title')}</span>
        <span className="suit-topbar-section qr-title">{t(`nav.${route}`)}</span>
        {status && (
          <span className={`suit-env suit-env-${status.environment}`}>
            {t(`app.${status.environment}`)}
          </span>
        )}
      </header>
      <main className="suit-main">
        {route === 'home' ? (
          <Home />
        ) : route === 'settings' ? (
          <SettingsPage dock={dock} onDock={changeDock} status={status} />
        ) : (
          <Placeholder route={route} />
        )}
      </main>
      <Dock route={route} position={dock} onNavigate={setRoute} />
    </div>
  );
}
