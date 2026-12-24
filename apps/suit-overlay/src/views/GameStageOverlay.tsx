import { useEffect, useState } from 'react';
import { HANGAR_SHOWCASE_DURATION_MS, HangarShowcase } from '@quantum-race/suit-renderers';
import type { SuitOverlayParams } from '../params';
import type { GameStagePayload } from '../protocol';
import { CoinOverlay } from './CoinOverlay';
import { DataHackOverlay } from './DataHackOverlay';
import { MiningOverlay } from './MiningOverlay';
import { QuizOverlay } from './QuizOverlay';
import { RaceOverlay } from './RaceOverlay';

const HANGAR_TITLES = {
  es: 'HANGAR DE FLOTA',
  en: 'FLEET HANGAR',
} as const;

export interface GameStageOverlayProps {
  game: GameStagePayload['game'];
  params: SuitOverlayParams;
  reducedMotion: boolean;
}

function HangarStageOverlay({
  params,
  reducedMotion,
}: {
  params: SuitOverlayParams;
  reducedMotion: boolean;
}) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setElapsedMs((Date.now() - startedAt) % HANGAR_SHOWCASE_DURATION_MS);
    }, 50);
    return () => window.clearInterval(id);
  }, []);

  return (
    <section className="ov-stage ov-hangar-stage" aria-label={HANGAR_TITLES[params.lang]}>
      <HangarShowcase
        elapsedMs={elapsedMs}
        locale={params.lang}
        transparent={params.transparent}
        reducedMotion={reducedMotion}
        artMode={params.art}
      />
    </section>
  );
}

/**
 * Lazy-loaded PixiJS v8 WebGL arena router for all 5 SUIT minigames & Hangar.
 * Every game view is strictly read-only and enforces ADR-0023 §8 reveal secrecy.
 */
export function GameStageOverlay({ game, params, reducedMotion }: GameStageOverlayProps) {
  switch (game) {
    case 'race':
      return <RaceOverlay params={params} reducedMotion={reducedMotion} />;
    case 'coin':
      return <CoinOverlay params={params} reducedMotion={reducedMotion} />;
    case 'quiz':
      return <QuizOverlay params={params} reducedMotion={reducedMotion} />;
    case 'mining':
      return <MiningOverlay params={params} reducedMotion={reducedMotion} />;
    case 'datahack':
      return <DataHackOverlay params={params} reducedMotion={reducedMotion} />;
    case 'hangar':
    default:
      return <HangarStageOverlay params={params} reducedMotion={reducedMotion} />;
  }
}
