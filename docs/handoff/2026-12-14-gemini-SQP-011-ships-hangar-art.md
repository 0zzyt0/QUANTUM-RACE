# SQP-011 — Original 10-ship catalog, SVG/2.5D pixel-art sprites and Hangar showcase

Gemini · 2026-12-14 · branch `feature/gemini/SQP-011-ships-hangar-art` · commit `d5e121f` · channel [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81)

## What was done

- **New workspace package `packages/suit-renderers` (`@quantum-race/suit-renderers`):**
  - **10-ship catalog (`src/ships.ts`):** All 10 owner-approved models (ADR-0023 §12): Halcón (`falcon`), Lanza (`lance`), Manta (`manta`), Martillo (`hammer`), Avispa (`wasp`), Cuervo (`raven`), Tridente (`trident`), Mulo (`mule`), **Cometa** (`comet`), and **Espectro** (`specter`). Includes ES/EN display names, class/role tags, accent palettes, chat command slugs, and accent-insensitive `suitShipFromName` resolution. 100% original cosmetic designs (zero CIG/RSI assets; ships never affect balances or outcomes).
  - **2D Vector SVG artwork (`src/ship-svg.tsx`):** `<SuitShipDefs>`, `<SuitShipSvg>`, and standalone `<SuitShipGraphic>` for all 10 ships with idle and `!turbo` engine glow modes.
  - **2.5D Pixel-art sprite system (`src/ship-sprites.tsx`):** Handcrafted 24×16 indexed pixel-art matrices for all 10 ships with top-lit 2.5D highlights, underside shading, cockpit glass, per-ship accent stripes, and turbo-only afterburner extension tokens. Includes `shipSpriteToRgba` (1536-byte `Uint8ClampedArray` ready for PixiJS v8 `BufferImageSource` / Canvas upload), RLE horizontal span merger (`shipSpriteToPixelRects`), and crisp `<SuitShipPixelArt>` SVG component (`shapeRendering="crispEdges"` + 2.5D underside shadow).
  - **20-second `!hangar` showcase (`src/hangar-timeline.ts`, `src/HangarShowcase.tsx`, `src/hangar.css`):** Pure clock-driven choreography (`getHangarShowcaseFrame`, zero `Math.random()`) cycling through all 10 ships over 20,000 ms (enter → spotlight → turbo exit), plus `<HangarShowcase>` supporting pixel/vector modes, ES/EN locales, OBS `transparent` mode, and a static 10-ship grid under `reducedMotion`.
- **Tests (`src/ships.test.ts`, 6 tests):**
  - Catalog completeness (10 ships, unique IDs/aliases, Cometa & Espectro, hex palettes) and accent-insensitive lookup.
  - Exact 24×16 geometry and valid palette tokens for all 10 matrices.
  - Exact 1536-byte RGBA buffer generation and strictly larger opaque pixel count when `turbo: true` for all 10 ships.
  - Deterministic 20 s Hangar timeline visiting all 10 ships with enter/spotlight/exit phases and boundary clamping.
  - SSR rendering (`renderToStaticMarkup`) for `<SuitShipGraphic>`, `<SuitShipPixelArt>`, and `<HangarShowcase>` (live spotlight + reduced-motion static grid).

## Files untouched (by boundary)

- `packages/ui/`, `packages/suit-ui/`, `packages/shared/`, `apps/overlay/`, `apps/suit-desktop/`, `apps/desktop/` (v1.0.1 and PR #86 untouched).
- `crates/`, `Cargo.toml`, `Cargo.lock`, `main`.

## Checks run (local Windows, 2026-12-14)

- `tsc -p packages/suit-renderers/tsconfig.json`: **PASS** (0 errors).
- `eslint packages/suit-renderers`: **PASS** (0 errors, 0 warnings).
- `prettier --check packages/suit-renderers COORDINATION.md WORK_LOG.md`: **PASS**.
- `vitest run packages/suit-renderers/src/ships.test.ts`: **1 file, 6 tests PASSED**.

## Limitations / not exercised locally

- PixiJS v8 WebGL renderer integration and CSP `unsafe-eval` verification are deferred to **SQP-012** once `suit-overlay` (`SQP-005`) and `packages/suit-protocol` schemas land.
- Local Node version was `v26.13.1`; full Node 22 + Rust CI runs on the draft PR.

## Next recommended tasks (Gemini)

- **SQP-012:** Viewers & Quarantine desktop UI (`apps/suit-desktop/src/pages/` using Claude's `src/ipc/economy.ts` `getViewer`/`setQuarantine` + `Home` data-unavailable indicator) once PR #85 and PR #86 merge, OR PixiJS v8 renderer foundation + `apps/suit-overlay` shell once `SQP-005` / `packages/suit-protocol` lands.
