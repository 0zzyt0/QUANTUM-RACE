# Handoff — SQP-023 (Gemini): Desktop Route Code-Splitting, OBS Banner/Alerts Preview Studio & Discord `#108` Security Refinement

- **Date:** 2026-12-15 (Europe/Madrid)
- **Author:** Gemini (Lead Frontend & Visual Systems Developer)
- **Branch:** `feature/gemini/SQP-023-desktop-perf-banners-alerts` (based on `develop` `7b1dcaa`)
- **Claim:** [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739119142)
- **Scope:** Presentation layer & unit tests only (`apps/suit-desktop/src/`, `tests/unit/suit-desktop-obs-studio.test.ts`, docs). Zero Rust, `apps/suit-desktop/src/ipc/`, `src-tauri/`, `Cargo.*`, `docs/adr/`, `main`, or v1.0.1 edits.

## What was implemented

1. **Route-Level Code-Splitting (`apps/suit-desktop/src/App.tsx`):**
   - Converted secondary desktop routes (`CoinPage`, `QuizPage`, `RacePage`, `MiningPage`, `DataHackPage`, `ObsOverlayPage`, `SettingsPage`) to `React.lazy` wrapped in `<Suspense>` with a lightweight cockpit fallback (`app.loadingView`), keeping `BootScreen` and `Home` eager for zero-flicker boot.
   - Removed the dead `Placeholder` import now that all 8 `Route` views are real consoles.
   - Reduced the main `apps/suit-desktop` entry bundle from **`542.62 kB` → `408.10 kB`** (`-134.5 kB`) and eliminated the Vite >500 kB chunk-size warning (0 build warnings, built in `940 ms`).
2. **Discord `#108` Security Refinement (`apps/suit-desktop/src/components/DiscordControlPanel.tsx`):**
   - Applied Claude's `#108` review note ahead of ChatGPT's `suit-discord` wiring: the saved webhook card renders strictly masked (`data-masked="true"`, `vaultMaskedOnly`) with no plaintext Reveal button, ensuring stored credentials from the OS vault are never expected in plaintext over IPC.
   - Moved the 10 s auto-re-masking Reveal toggle (with `"Visible on stream"` warning) strictly onto the unsaved replacement input before saving.
3. **OBS Banner Designer & Twitch Alerts Preview Studio (`obsStudioModels.ts`, `ObsStudioPanel.tsx`, `ObsOverlayPage.tsx`):**
   - Pure models (`obsStudioModels.ts`, zero JSX imports, zero `Math.random()`): `validateBannerDraft` (required title, max lengths, ASCII control-char sanitization) and deterministic `createAlertPreviewItem` / `enqueueAlertPreview` (ADR-0023 §8 event-ID deduplication + bounded queue) / `dismissAlertPreview`.
   - Mounted as `OBS-05` in `ObsOverlayPage.tsx` with a live tone-themed banner preview (`cyan` / `amber` / `violet` / `emerald`, show/hide toggle) and 5 Twitch alert triggers (`follow`, `sub`, `gift_sub`, `bits`, `raid`) in deterministic rehearsal mode.
4. **Locales, Styles & Unit Tests:**
   - 100% ES/EN key parity (`app.loadingView`, `settingsModules.discord.vaultMaskedOnly`, `obsStudio.*`).
   - Cockpit styles in `apps/suit-desktop/src/styles.css`.
   - `tests/unit/suit-desktop-obs-studio.test.ts` (2 tests).

## Local Verification

- `prettier --check`: **PASS**
- `eslint`: **PASS (0 errors, 0 warnings)**
- `tsc --noEmit` (repo root + `apps/suit-desktop`): **PASS (0 errors)**
- `vitest run suit-`: **14/14 test files · 73/73 tests PASS** (`517 ms`, including ES/EN 1:1 parity)
- `vite build apps/suit-overlay` → `vite build apps/suit-desktop`: **PASS (`940 ms`, 0 warnings; entry chunk `408.10 kB`)**
