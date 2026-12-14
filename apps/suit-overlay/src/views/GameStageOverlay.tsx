import { useEffect, useState } from 'react';
import { HANGAR_SHOWCASE_DURATION_MS, HangarShowcase } from '@quantum-race/suit-renderers';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { PixelSceneView } from '../pixi/PixelSceneView';
import type { GameStagePayload } from '../protocol';
import { RaceOverlay } from './RaceOverlay';

const ACCENT_BY_GAME: Record<GameStagePayload['game'], number> = {
  coin: 0xffb020,
  quiz: 0x00e0ff,
  race: 0x9568ff,
  mining: 0x00e5a0,
  datahack: 0xff3b5c,
  hangar: 0x22d3ee,
};

const TITLES: Record<GameStagePayload['game'], { es: string; en: string }> = {
  coin: { es: 'CARA O CRUZ', en: 'HEADS OR TAILS' },
  quiz: { es: 'SC QUIZ!', en: 'SC QUIZ!' },
  race: { es: 'QUANTUM RACE 2.5D', en: 'QUANTUM RACE 2.5D' },
  mining: { es: 'MINERÍA LOCA', en: 'MINERÍA LOCA' },
  datahack: { es: 'DATAHACK', en: 'DATAHACK' },
  hangar: { es: 'HANGAR DE FLOTA', en: 'FLEET HANGAR' },
};

const PHASES = {
  es: {
    idle: 'EN ESPERA',
    lobby: 'LOBBY ABIERTO · !unirse',
    running: 'EN CURSO',
    safety_delay: 'VENTANA DE SEGURIDAD',
    reveal: 'REVELACIÓN',
    finished: 'FINALIZADO',
  },
  en: {
    idle: 'STANDBY',
    lobby: 'LOBBY OPEN · !unirse',
    running: 'LIVE',
    safety_delay: 'SAFETY DELAY',
    reveal: 'REVEAL',
    finished: 'FINISHED',
  },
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
    <section className="ov-stage ov-hangar-stage" aria-label={TITLES.hangar[params.lang]}>
      <HangarShowcase
        elapsedMs={elapsedMs}
        locale={params.lang}
        transparent={params.transparent}
        reducedMotion={reducedMotion}
        artMode="pixel"
      />
    </section>
  );
}

/**
 * PixiJS v8 WebGL arena + read-only HUD shell for SUIT minigames & Hangar.
 * Routes Quantum Race to the dedicated PixiJS 2.5D renderer (`RaceOverlay`)
 * and Hangar to the deterministic 10-ship `<HangarShowcase>`.
 */
export function GameStageOverlay({ game, params, reducedMotion }: GameStageOverlayProps) {
  if (game === 'race') {
    return <RaceOverlay params={params} reducedMotion={reducedMotion} />;
  }
  if (game === 'hangar') {
    return <HangarStageOverlay params={params} reducedMotion={reducedMotion} />;
  }

  return <GenericGameStageOverlay game={game} params={params} reducedMotion={reducedMotion} />;
}

function GenericGameStageOverlay({ game, params, reducedMotion }: GameStageOverlayProps) {
  const demoFallback: GameStagePayload | undefined = params.demo
    ? {
        game,
        phase: 'lobby',
        participantCount: 12,
        entryFeeQc: 100,
        prizeLabel: '1.000 QC',
        cosmeticSeed: 20261214,
        headline:
          params.lang === 'en'
            ? 'PixiJS v8 WebGL stage ready · awaiting Rust state stream'
            : 'Escenario PixiJS v8 WebGL listo · esperando flujo Rust',
        maskedPrompt: game === 'datahack' ? '_ _ _ _ _ - _ _ _ _ _ _ _' : undefined,
      }
    : undefined;

  const { snapshot } = useSuitOverlay<GameStagePayload>(game, params.token, {
    demoFallback,
    enabled: !params.demo,
  });

  const active = snapshot ?? demoFallback;
  const phaseLabel = active ? PHASES[params.lang][active.phase] : PHASES[params.lang].idle;

  return (
    <section className="ov-stage" aria-label={TITLES[game][params.lang]}>
      <PixelSceneView
        seed={active?.cosmeticSeed ?? 20261214}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
        accentHex={ACCENT_BY_GAME[game]}
      />
      <div className="ov-stage-hud">
        <header className="ov-stage-bar">
          <span className="ov-title">{TITLES[game][params.lang]}</span>
          <span className="ov-stage-phase ov-num">{phaseLabel}</span>
          {active && (
            <span className="ov-stage-count ov-num">
              {active.participantCount} {params.lang === 'en' ? 'PILOTS' : 'PILOTOS'}
            </span>
          )}
        </header>
        {active?.maskedPrompt && (
          <div className="ov-stage-center">
            <p className="ov-masked-word ov-num">{active.maskedPrompt}</p>
          </div>
        )}
        {active?.headline && (
          <footer className="ov-stage-foot">
            <span>{active.headline}</span>
            {active.prizeLabel && <strong className="ov-num">{active.prizeLabel}</strong>}
          </footer>
        )}
      </div>
    </section>
  );
}
