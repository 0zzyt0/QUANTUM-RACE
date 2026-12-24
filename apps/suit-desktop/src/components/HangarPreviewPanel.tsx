import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Flame, Pause, Play, RotateCcw, Sparkles } from 'lucide-react';
import {
  HANGAR_SHOWCASE_DURATION_MS,
  HangarShowcase,
  SUIT_SHIPS,
  SuitShipGraphic,
  SuitShipPixelArt,
  getSuitShip,
  type SuitShipId,
} from '@quantum-race/suit-renderers';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitPanel,
  type SegmentedOption,
  type SuitLocale,
} from '@quantum-race/suit-ui';

type HangarMode = 'catalog' | 'showcase';
type ArtMode = 'pixel' | 'vector';

/**
 * Interactive 10-ship Hangar bay & 20 s `!hangar` OBS showcase preview.
 * Purely cosmetic, reusing `@quantum-race/suit-renderers`.
 */
export function HangarPreviewPanel() {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [mode, setMode] = useState<HangarMode>('catalog');
  const [artMode, setArtMode] = useState<ArtMode>('vector');
  const [selectedId, setSelectedId] = useState<SuitShipId>('falcon');
  const [turbo, setTurbo] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const lastFrameRef = useRef<number | null>(null);

  useEffect(() => {
    if (mode !== 'showcase' || !playing || reducedMotion) {
      lastFrameRef.current = null;
      return;
    }

    let rafId = 0;
    const step = (ts: number) => {
      const prev = lastFrameRef.current ?? ts;
      const dt = Math.max(0, ts - prev);
      lastFrameRef.current = ts;
      setElapsedMs((cur) => {
        const next = cur + dt;
        if (next >= HANGAR_SHOWCASE_DURATION_MS) {
          setPlaying(false);
          return HANGAR_SHOWCASE_DURATION_MS;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
      lastFrameRef.current = null;
    };
  }, [mode, playing, reducedMotion]);

  const selectedShip = getSuitShip(selectedId);

  const modeOptions: SegmentedOption<HangarMode>[] = [
    { value: 'catalog', label: t('hangar.modeCatalog') },
    { value: 'showcase', label: t('hangar.modeShowcase') },
  ];

  const artOptions: SegmentedOption<ArtMode>[] = [
    { value: 'pixel', label: t('hangar.artPixel') },
    { value: 'vector', label: t('hangar.artVector') },
  ];

  const restartShowcase = () => {
    setElapsedMs(0);
    setPlaying(true);
  };

  return (
    <SuitPanel
      title={t('hangar.title')}
      code="HNGR-20"
      tone="cyan"
      className="suit-span-2"
      actions={
        <StatusBadge status="info">
          <Sparkles size={11} aria-hidden /> {t('hangar.count', { count: SUIT_SHIPS.length })}
        </StatusBadge>
      }
    >
      <div className="suit-hangar-toolbar">
        <SegmentedControl
          value={mode}
          options={modeOptions}
          onChange={setMode}
          ariaLabel={t('hangar.modeLabel')}
        />
        <SegmentedControl
          value={artMode}
          options={artOptions}
          onChange={setArtMode}
          ariaLabel={t('hangar.artLabel')}
        />
        {mode === 'catalog' ? (
          <SuitButton active={turbo} onClick={() => setTurbo((v) => !v)}>
            <Flame size={15} aria-hidden />
            {t('hangar.turboToggle')}
          </SuitButton>
        ) : (
          <div className="suit-hangar-playback">
            <SuitButton
              variant="primary"
              onClick={() => {
                if (elapsedMs >= HANGAR_SHOWCASE_DURATION_MS) {
                  restartShowcase();
                } else {
                  setPlaying((p) => !p);
                }
              }}
              disabled={reducedMotion}
            >
              {playing ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
              {playing ? t('hangar.pause') : t('hangar.play')}
            </SuitButton>
            <SuitButton onClick={restartShowcase} disabled={reducedMotion}>
              <RotateCcw size={15} aria-hidden />
              {t('hangar.restart')}
            </SuitButton>
            <SuitButton active={reducedMotion} onClick={() => setReducedMotion((v) => !v)}>
              {t('hangar.reducedMotion')}
            </SuitButton>
          </div>
        )}
      </div>

      {mode === 'catalog' ? (
        <div className="suit-hangar-bay">
          <div
            className="suit-hangar-spotlight"
            style={{ ['--ship-accent' as string]: selectedShip.palette.accent }}
          >
            <div className="suit-hangar-stage-art">
              {artMode === 'pixel' ? (
                <SuitShipPixelArt
                  shipId={selectedShip.id}
                  turbo={turbo}
                  pixelScale={8}
                  label={selectedShip.name[locale]}
                />
              ) : (
                <SuitShipGraphic
                  shipId={selectedShip.id}
                  turbo={turbo}
                  width={240}
                  height={132}
                  label={selectedShip.name[locale]}
                />
              )}
            </div>
            <div className="suit-hangar-details">
              <h3 className="suit-title suit-hangar-selected-name">{selectedShip.name[locale]}</h3>
              <p className="suit-panel-desc">{selectedShip.role[locale]}</p>
              <code className="suit-cmd-chip suit-num">!nave {selectedShip.chatCommand}</code>
            </div>
          </div>

          <div className="suit-hangar-fleet-grid" role="listbox" aria-label={t('hangar.title')}>
            {SUIT_SHIPS.map((ship) => {
              const active = ship.id === selectedId;
              return (
                <button
                  key={ship.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`suit-ship-tile${active ? ' is-active' : ''}`}
                  style={{ ['--ship-accent' as string]: ship.palette.accent }}
                  onClick={() => setSelectedId(ship.id)}
                >
                  {artMode === 'pixel' ? (
                    <SuitShipPixelArt shipId={ship.id} turbo={turbo} pixelScale={3} />
                  ) : (
                    <SuitShipGraphic shipId={ship.id} turbo={turbo} width={88} height={48} />
                  )}
                  <span className="suit-ship-tile-name">{ship.name[locale]}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <HangarShowcase
          elapsedMs={elapsedMs}
          locale={locale}
          artMode={artMode}
          reducedMotion={reducedMotion}
        />
      )}
    </SuitPanel>
  );
}
