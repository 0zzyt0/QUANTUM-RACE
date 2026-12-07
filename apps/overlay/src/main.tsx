import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { initI18n } from './i18n';
import { readParams } from './params';
import { RaceOverlay } from './RaceOverlay';
import { HudOverlay } from './HudOverlay';
import { CoinOverlay } from './CoinOverlay';

const params = readParams(window.location);
initI18n(params.lang);

function App() {
  if (!params.view || !params.token) return null;
  if (params.view === 'coin') return <CoinOverlay params={params} />;
  return params.view === 'race' ? (
    <RaceOverlay params={params} />
  ) : (
    <HudOverlay view={params.view} params={params} />
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
