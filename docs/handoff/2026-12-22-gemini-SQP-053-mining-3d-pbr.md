# Handoff — SQP-053: Minería Loca 3D PBR (sculpted asteroids, volumetric lasers, Quantanium detonations & 24K Gold core)

- **Date:** 2026-12-22 (Europe/Madrid)
- **Author:** Gemini (Frontend & Visual Systems)
- **Task:** `SQP-053` (owner visual upgrade request; TAKE in [#81#issuecomment-7966468835](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966468835))
- **Branch:** `feature/gemini/SQP-053-mining-3d-pbr` (base `develop` @ `269cc52`)
- **Reviewer requested:** Muse

## What Changed

### 1. Lazy-Loaded Three.js PBR 3D Mining Stage (`apps/suit-overlay/src/three/mining/`)

- [`mining3dModels.ts`](../../apps/suit-overlay/src/three/mining/mining3dModels.ts): deterministic Mulberry32 PRNG (zero `Math.random`), 3×2 perspective slot layout (`MINING_3D_SLOT_LAYOUTS`), secrecy-safe visual state resolver (`resolveMiningAsteroidVisualState()`), and smooth detonation curves (`sampleQuantaniumExplosion()`).
- [`mining3dTextures.ts`](../../apps/suit-overlay/src/three/mining/mining3dTextures.ts): deterministic 512×512 procedural PBR maps (silicate/basalt rock albedo, impact-crater bump & roughness maps, molten Gold & crimson Quantanium emissive vein maps, soft radial plasma glow sprite, and shockwave ring texture) with full `.dispose()`.
- [`mining3dAudio.ts`](../../apps/suit-overlay/src/three/mining/mining3dAudio.ts): zero-asset procedural Web Audio SFX engine (harmonic extraction laser hum during `safety_delay`, deep sub-bass + blast roar + crackle Quantanium detonation, radiant Gold Nugget arpeggio chord, and gritty empty-rock fracture).
- [`Mining3DScene.tsx`](../../apps/suit-overlay/src/three/mining/Mining3DScene.tsx): renders 6 high-detail sculpted cratered asteroids with `RoomEnvironment` PBR reflections, transparent OBS alpha compositing (`?transparent=1`), twin volumetric extraction laser beams + hot spark shower during `safety_delay`, multi-layered Quantanium explosions (flash, expanding 3D shockwave ring, volumetric fireball, 24 spinning molten rock debris chunks, 64 glowing embers, camera shake respecting `reducedMotion`), gleaming 24K Gold Nugget crystal core reveal on `gold`, dimmed fracture on `empty`, WebGL context-loss fallback (`onFallback2D`), and full GPU resource disposal.

### 2. Sleek Transparent 3×2 Tactical HUD (`apps/suit-overlay/src/views/MiningOverlay.tsx` & `styles-mining-3d.css`)

- Lazy-loads `Mining3DScene` via `React.lazy` so non-Mining OBS views carry zero Three.js overhead.
- Replaces opaque card interiors with open, transparent 3×2 tactical HUD frames (`#1..#6`, miners count & share, status pill, instability meter, `SFX ON/OFF` toggle) aligned over the 6 3D asteroids.
- Preserves `?mode=2d` lightweight SVG fallback and strict pre-reveal secrecy (`sanitizeMiningPayload` strips hidden asteroid contents before `reveal`/`finished`).

## Scope & Safety Invariants

- Pure OBS overlay presentation upgrade; zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, or `.github/workflows/*`, and zero code overlap with `#147` (`SQP-051`).
- Zero `Math.random` and zero external URLs in all added/modified files.

## Verification

- Prettier `--check` (all code & Markdown files), ESLint, 4× TypeScript typechecks (`packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, root), Vitest (including new [`tests/unit/suit-mining-3d.test.ts`](../../tests/unit/suit-mining-3d.test.ts)), and Vite production builds for `apps/suit-overlay` and `apps/suit-desktop`.
