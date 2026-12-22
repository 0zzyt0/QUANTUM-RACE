import { Suspense, lazy, useEffect, useState } from 'react';
import { readOverlayParams, type SuitOverlayParams } from './params';
import { OverlayFrame } from './scale';
import { AlertsOverlay } from './views/AlertsOverlay';
import { BalanceOverlay } from './views/BalanceOverlay';
import { BannerOverlay } from './views/BannerOverlay';
import { GiveawayOverlay } from './views/GiveawayOverlay';
import { RankingOverlay } from './views/RankingOverlay';

// Lazy-load PixiJS WebGL stage so pure HUD overlays (balance, ranking, alerts, banner) stay ultra-light in OBS CEF.
const GameStageOverlay = lazy(() =>
  import('./views/GameStageOverlay').then((m) => ({ default: m.GameStageOverlay })),
);

function useReducedMotion(mode: SuitOverlayParams['motion']): boolean {
  const [prefers, setPrefers] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefers(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  if (mode === 'reduced') return true;
  if (mode === 'full') return false;
  return prefers;
}

export function SuitOverlayApp({ initialParams }: { initialParams?: SuitOverlayParams }) {
  const params = initialParams ?? readOverlayParams(window.location);
  const reducedMotion = useReducedMotion(params.motion);

  if (!params.view || (!params.token && !params.demo)) {
    return null;
  }

  const effectiveTransparent =
    params.transparent || (params.view === 'coin' && params.mode !== '2d');

  return (
    <OverlayFrame
      layout={params.layout}
      transparent={effectiveTransparent}
      reducedMotion={reducedMotion}
    >
      {params.view === 'balance' ? (
        <BalanceOverlay params={params} />
      ) : params.view === 'ranking' ? (
        <RankingOverlay params={params} />
      ) : params.view === 'alerts' ? (
        <AlertsOverlay params={params} />
      ) : params.view === 'banner' ? (
        <BannerOverlay params={params} />
      ) : params.view === 'giveaway' ? (
        <GiveawayOverlay params={params} reducedMotion={reducedMotion} />
      ) : (
        <Suspense fallback={null}>
          <GameStageOverlay game={params.view} params={params} reducedMotion={reducedMotion} />
        </Suspense>
      )}
    </OverlayFrame>
  );
}
