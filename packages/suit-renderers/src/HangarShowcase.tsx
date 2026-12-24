import { HANGAR_SHOWCASE_DURATION_MS, getHangarShowcaseFrame } from './hangar-timeline';
import { SuitShipArt, type ShipArtFallbackEvent } from './ship-art';
import { DEFAULT_SHIP_CATALOG, type HangarArtMode, type ShipCatalogEntry } from './ship-catalog';

export interface HangarShowcaseProps {
  /** Authoritative elapsed showcase time in ms ([0, durationMs]). */
  elapsedMs: number;
  durationMs?: number;
  locale?: 'es' | 'en';
  /** SVG by default (`SQP-079`); `'vector'` aliases `'svg'`; `'pixel'` forces Pixel Art. */
  artMode?: HangarArtMode;
  /** Extensible data-driven ship catalog (defaults to the 10 core SUIT ships). */
  ships?: readonly ShipCatalogEntry[];
  /** Invoked whenever an SVG asset is missing/corrupt/fails and falls back to Pixel Art. */
  onArtFallback?: (event: ShipArtFallbackEvent) => void;
  reducedMotion?: boolean;
  transparent?: boolean;
  className?: string;
}

const LABELS = {
  es: {
    eyebrow: 'HANGAR DE NAVES · CATÁLOGO DE FLOTA',
    hint: 'Elige tu nave en el chat:',
    commandPrefix: '!nave',
  },
  en: {
    eyebrow: 'SHIP HANGAR · FLEET CATALOG',
    hint: 'Pick your ship in chat:',
    commandPrefix: '!nave',
  },
} as const;

/**
 * 20-second `!hangar` showcase presentation (for OBS `/overlay/hangar` and
 * desktop preview). Purely driven by `elapsedMs` — never owns game state.
 */
export function HangarShowcase({
  elapsedMs,
  durationMs = HANGAR_SHOWCASE_DURATION_MS,
  locale = 'es',
  artMode = 'svg',
  ships = DEFAULT_SHIP_CATALOG,
  onArtFallback,
  reducedMotion = false,
  transparent = false,
  className = '',
}: HangarShowcaseProps) {
  const catalog = ships.length > 0 ? ships : DEFAULT_SHIP_CATALOG;
  const copy = LABELS[locale];
  const frame = getHangarShowcaseFrame(elapsedMs, durationMs, catalog);
  const ship = frame.activeShip;

  const rootClasses = [
    'suit-hangar',
    transparent ? 'suit-hangar-transparent' : '',
    reducedMotion ? 'suit-hangar-reduced' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (reducedMotion) {
    return (
      <section className={rootClasses} aria-label={copy.eyebrow}>
        <header className="suit-hangar-head">
          <span className="suit-hangar-eyebrow">{copy.eyebrow}</span>
          <span className="suit-hangar-hint">
            {copy.hint} <code>{copy.commandPrefix} &lt;modelo&gt;</code>
          </span>
        </header>
        <div className="suit-hangar-static-grid">
          {catalog.map((s) => (
            <div
              key={s.id}
              className="suit-hangar-static-card"
              style={{ ['--ship-accent' as string]: s.palette.accent }}
            >
              <SuitShipArt
                ship={s}
                artMode={artMode}
                width={116}
                height={66}
                pixelScale={4}
                label={s.name[locale]}
                onFallback={onArtFallback}
              />
              <p className="suit-hangar-card-name">{s.name[locale]}</p>
              <p className="suit-hangar-card-role">{s.role[locale]}</p>
              <code className="suit-hangar-card-cmd">
                {copy.commandPrefix} {s.chatCommand}
              </code>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section
      className={rootClasses}
      style={{ ['--ship-accent' as string]: ship.palette.accent }}
      aria-label={copy.eyebrow}
    >
      <header className="suit-hangar-head">
        <span className="suit-hangar-eyebrow">{copy.eyebrow}</span>
        <span className="suit-hangar-counter">
          {String(frame.activeIndex + 1).padStart(2, '0')} / {catalog.length}
        </span>
      </header>

      <div className="suit-hangar-stage">
        <div
          className="suit-hangar-actor"
          style={{
            transform: `translate3d(${(frame.offsetX * 260).toFixed(1)}px, ${frame.offsetY.toFixed(1)}px, 0)`,
            opacity: Number(frame.opacity.toFixed(3)),
          }}
        >
          <SuitShipArt
            ship={ship}
            artMode={artMode}
            turbo={frame.turbo}
            width={280}
            height={156}
            pixelScale={10}
            label={ship.name[locale]}
            onFallback={onArtFallback}
          />
        </div>

        <div className="suit-hangar-callout">
          <h2 className="suit-hangar-ship-name">{ship.name[locale]}</h2>
          <p className="suit-hangar-ship-role">{ship.role[locale]}</p>
          <p className="suit-hangar-cmd">
            {copy.hint}{' '}
            <code>
              {copy.commandPrefix} {ship.chatCommand}
            </code>
          </p>
        </div>
      </div>

      <footer className="suit-hangar-roster" aria-hidden>
        {catalog.map((s, idx) => (
          <span
            key={s.id}
            className={`suit-hangar-pill${idx === frame.activeIndex ? ' is-active' : idx < frame.activeIndex ? ' is-seen' : ''}`}
          >
            {s.name[locale]}
          </span>
        ))}
      </footer>
    </section>
  );
}
