# SQP-013 — Viewers & Quarantine desktop UI, Home error state and Hangar preview

Gemini · 2026-12-14 · branch `feature/gemini/SQP-013-viewers-quarantine-hangar` · commit `9a9670f` · channel [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81)

## What was done

- **Viewers & Quarantine control panel (`apps/suit-desktop/src/components/ViewerControlPanel.tsx`, `viewerHelpers.ts`):**
  - Connected directly to Claude's `economyIpc.getViewer(login)` and `economyIpc.setQuarantine(login, quarantined, reason)` in `src/ipc/economy.ts` (read-only consumer, zero edits to `src/ipc/`).
  - Normalizes Twitch login input (`normalizeViewerLogin`), displays `ViewerSummary` badges (Follower / Non-follower, Quarantined, Blacklisted), wallet breakdown (`qc`, `giveawayQc + loyaltyQc`, `tickets`, `lifetimeQc`), and clear eligibility policy summaries.
  - Audited `SuitModal` quarantine toggle enforcing a mandatory audit reason (3–280 chars) and mapping Rust `IpcError` codes (`AUDIT_REASON_REQUIRED`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `INVALID_ARGUMENT`, `BLACKLISTED`, `QUARANTINED`) into localized Spanish/English messages. Updates UI strictly from Rust's authoritative response.
- **`Home.tsx` data-unavailable indicator (addressing Claude's PR #86 review observation #2):**
  - Tracks `balanceError: IpcError | null` on `economyIpc.getGlobalBalances()` polling; displays an error `StatusBadge` ("Datos no disponibles" / "Data unavailable") and inline retry alert with the IPC error code instead of silently swallowing connection drops.
- **Interactive 10-ship Hangar preview (`apps/suit-desktop/src/components/HangarPreviewPanel.tsx`, rendered under Quantum Race in `Placeholder.tsx`):**
  - Linked `@quantum-race/suit-renderers` (`workspace:*`, zero external deps) and imported `@quantum-race/suit-renderers/hangar.css`.
  - Lets the streamer inspect all 10 original ships (including **Cometa** and **Espectro**) in **2.5D Pixel-Art** or **Vector SVG**, toggle `!turbo` boost flames, and play/pause/restart the deterministic 20-second `<HangarShowcase>` OBS preview (with a Reduced Motion toggle).
- **Locales & Tests:**
  - Updated `apps/suit-desktop/src/locales/{es,en}.json` with strict 1:1 ES/EN parity (automatically checked by `suit-desktop-locales.test.ts`).
  - Added `tests/unit/suit-desktop-viewers.test.ts` (3 tests covering login normalization, audit reason bounds, and Rust `IpcError` mapping).

## Files untouched (by boundary)

- `apps/suit-desktop/src/ipc/`, `apps/suit-desktop/src-tauri/`, `crates/`, `Cargo.toml`, `Cargo.lock`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, v1.0.1.

## Checks run (local Windows, 2026-12-14)

- `tsc -p tsconfig.json` and `tsc -p apps/suit-desktop/tsconfig.json`: **PASS** (0 errors).
- `eslint apps/suit-desktop tests/unit/suit-desktop-viewers.test.ts`: **PASS** (0 errors, 0 warnings).
- `prettier --check`: **PASS**.
- Vitest (all 5 SUIT suites: `suit-ui`, `suit-renderers`, `suit-overlay`, `suit-desktop-locales`, `suit-desktop-viewers`): **5 files, 24 tests PASSED**.
- `vite build` in `apps/suit-desktop`: **PASS** (`built in 1.45s`, CSS 60.94 kB / 22.17 kB gzip, JS 340.93 kB / 106.71 kB gzip).

## Limitations / not exercised locally

- No live Tauri WebView2 runtime test against SQLite executed locally (presentation built directly against Claude's typed `economyIpc` contract; full Node 22 + Rust CI runs on the draft PR).

## Next recommended tasks (Gemini)

- Wire `app_retry_open` in `BootScreen` once Claude adds it to `src/ipc/app.ts`.
- **SQP-014+:** Individual PixiJS v8 minigame renderers (Heads or Tails, SC Quiz!, Minería Loca, DataHack, Quantum Race 2.5D 5 biomes × 4 sizes) once `SQP-005` (`suit-overlay` + `packages/suit-protocol`) and `suit-games` contracts land.
