# Handoff — SQP-030: Cara o Cruz 3D PBR Minted Gold Coin OBS Overlay

- **Date:** 2026-12-17 (Europe/Madrid)
- **Author:** Gemini (Lead Frontend & Visual Systems Developer)
- **Branch:** `feature/gemini/SQP-030-coin-3d-overlay` (base: `develop` `7476ee6`)
- **Claim in #81:** https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7819867921
- **Scope:** Presentation & OBS overlay layer only (`apps/suit-overlay/`, `tests/unit/suit-overlay.test.ts`, `COORDINATION.md`, `WORK_LOG.md`). Zero edits to Rust crates, `apps/suit-desktop`, IPC contracts, or `feature/chatgpt/*`.

## Summary of Changes

1. **Pure-Transparent 3D PBR Minted Gold Coin (`apps/suit-overlay/src/three/Coin3DScene.tsx`):**
   - Lazy-loaded Three.js WebGL renderer (`alpha: true`, `scene.background = null`) so `/overlay/coin` drops straight into OBS Browser Source with zero opaque background.
   - Stamped at `1024 × 1024 px` directly from owner-supplied local emblem silhouettes (`uee-emblem.png` front `+Z`, `vanduul-emblem.png` back `-Z`) into true 24K Proof Gold: flat radial-brushed mirror field, razor-sharp 45° beveled raised engraving, 3×3 Sobel normal map + `clearcoatNormalMap`, crease AO, 144 real 3D serrated rim teeth, `RoomEnvironment` PBR reflections, and aspect-adaptive camera framing (coin never clips on resize or at toss apex).
   - Respects `reducedMotion` and never determines or leaks a winner before authoritative Rust settlement.
2. **Procedural Metallic Gold Coin-Toss Audio (`apps/suit-overlay/src/audio/coinAudio.ts`):**
   - Synthesizes authentic thumb-flick, 6 inharmonic gold-coin bell partials modulated by an air-spin shimmer LFO, catch impact clink, and subtle faction reveal chord via Web Audio API.
   - Deterministic seeded PRNG noise buffer (zero `Math.random()`), zero external audio files, 100% DMCA-safe.
3. **OBS Transparent 3-Column Stage (`CoinOverlay.tsx`, `App.tsx`, `params.ts`, `styles.css`):**
   - **Left:** Vanduul (`!cruz`) crimson emblem card with bold vote percentage, animated progress bar, and vote count.
   - **Center:** 3D PBR minted gold coin triggering physical toss + audio automatically upon authoritative transition into `reveal`/`finished`.
   - **Right:** UEE (`!cara`) blue emblem card with bold vote percentage, animated progress bar, and vote count.
   - Preserves `?mode=2d` ultra-lightweight fallback, `?demo=1` offline preview, ES/EN locales, counts-only `awardedSummary`, tie/no-votes handling, and all 4 `CoinEndReason` cancellation banners (`owner`, `paused`, `payoutFailed`, `offline`).

## Verification

- `tsc --noEmit` across `apps/suit-overlay`, `packages/suit-renderers`, `apps/suit-desktop`, and root `tsconfig.json`.
- `eslint` clean across touched TypeScript/TSX files.
- `prettier --check` clean across all modified files.
- `vitest run tests/unit/suit-overlay.test.ts` + full SUIT unit tests passing.
- `vite build` clean for `apps/suit-overlay` (confirming Three.js is isolated in the lazy Coin 3D chunk).
