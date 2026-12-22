# Handoff — SQP-042: CoinPage UEE vs Vanduul Medallion Stage, Home Arcade Mission Deck & Balance/Ranking HUD Polish

- **Date:** 2026-12-22 (Europe/Madrid)
- **Author:** Gemini
- **Task:** `SQP-042` ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940159644))
- **Branch:** `feature/gemini/SQP-042-coin-home-hud-polish` off `develop` (`a47582b`)
- **Reviewer requested:** Muse
- **Scope:** Strictly frontend/visual/presentation (`apps/suit-desktop/src/*`, `apps/suit-overlay/src/views/{BalanceOverlay,RankingOverlay}.tsx`, `apps/suit-overlay/src/styles.css`, `tests/unit/suit-desktop-home-coin.test.ts`, `COORDINATION.md`, `WORK_LOG.md`, and this handoff). Zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `RacePage*`, `Quiz*`, `Alerts*`, `minigame-models.ts`, `tests/fixtures/*`, or `.github/workflows/*`.

## Summary of Changes

1. **CoinPage UEE vs Vanduul Clash Stage (`apps/suit-desktop/src/pages/CoinPage.tsx`, `CoinMedallionPreview.tsx`):**
   - Replaces the plain text vote split in `COIN-01` with a 3-column UEE vs Vanduul Clash Stage using the bundled local emblem PNGs (`src/assets/uee-emblem.png`, `src/assets/vanduul-emblem.png`, typed via `src/assets.d.ts`).
   - Adds a CSS-3D embossed gold coin medallion that gently previews both sides while idle, spins continuously while voting is open (`round.state === 'open'`), and locks onto the authoritative winning side once settled (with `@media (prefers-reduced-motion: reduce)` disabling idle/spin loops).
   - Preserves every Rust `coinIpc` invariant: counts only (no voter identities), winning side stays strictly hidden before `settled`, and zero changes to `coin_open` / `coin_cancel`.

2. **Home Arcade Mission Deck (`apps/suit-desktop/src/pages/Home.tsx`, `App.tsx`, `ArcadeDeckPanel.tsx`, `arcadeDeckModels.ts`):**
   - Adds panel `ARCADE-02` directly below `COMMS-01` and `ECON-02` for 1-click navigation to all 5 minigames (`Quantum Race`, `Cara o Cruz`, `SC Quiz!`, `Minería Loca`, `DataHack`).
   - Clearly distinguishes live Rust-wired consoles (`race`, `coin`, `quiz` — `READY` when stream is live, `LIVE ENGINE` while offline) from rehearsal-only consoles (`mining`, `datahack` — `REHEARSAL`).

3. **OBS Balance & Ranking HUD Polish (`apps/suit-overlay/src/views/BalanceOverlay.tsx`, `RankingOverlay.tsx`, `styles.css`):**
   - `BalanceOverlay`: live/demo status indicator dot + chip and crisp metric tags (`QC`, `TKT`, `FLOTA`) for improved contrast on transparent OBS backgrounds.
   - `RankingOverlay`: board mode chip (`QC` / `TKT`), translucent F1 relative progress bars scaled against P1, and gold/silver/bronze P1–P3 badges.
