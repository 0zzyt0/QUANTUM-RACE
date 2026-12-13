# Handoff — QR-049 QUANTUM PLAY reorganization (Claude)

_Date: 2026-12-08 · Branch: `feature/claude/QR-049-reorganize-quantum-play` · ADR-0019_

## Owner request (09:03) and answers

- Rename to «Quantum Play» → **visible name only** (data folder and IDs kept).
- Remove «Verificación de Justicia» → **tab and verifier, everything**.
- Button next to the banner in the Command Center → **show/hide in OBS** only.
- Backups + audit → **only merge the sections** (the backup already contains the audit log).

## What changed

- `nav.ts`: `NAV_GROUPS` (home, giveaway, games, community, system); `Route` is
  now `commandCenter | giveaway | coin | race | quiz | pilots | subRewards |
settings | backup`. The store remembers the inner tab per section
  (`tabs`, `go(route, tab?)`, `setTab`).
- `components/TabBar.tsx` (+ `useSectionTab`), `pages/sections/*` (Pilots,
  SettingsHub, BackupAudit, SubRewards). Existing pages are reused unchanged as
  tabs.
- `SimpleGiveaway.tsx`: tabs Sorteo · Quantum Points · Tickets · Calendario ·
  Historial.
- `pages/giveaway/ActiveBanner.tsx` in the Command Center: `BannerPreview` of
  the active giveaway + `giveaway.banner {visible}`; never opens or closes the
  giveaway.
- Dashboard DTO: `dailyGiveawayQp` now 30 days; new `dailyTickets` (positive
  ticket credits per local day). `DailyBarChart` takes `unit`/`label`.
- Visible name: locales, window title, HTML titles, NSIS shortcut/uninstall
  name and artifact names, banner mark.
- Removed `packages/giveaway-verifier` and its two CI steps.

## Evidence

- Typecheck, lint, Prettier clean; `pnpm test` 39 files, 486 passed, 1 skipped
  (the drop from 510 is the verifier's own tests).
- Built the desktop app and screenshot-checked the Command Center, Sorteo
  Mensual, Ajustes y Conexiones (General and Twitch) and Quantum Race under
  xvfb.

## Not done / next

- Leaderboards, hangar, sub rewards, QUIZ! and manual backup/restore remain
  placeholders with their phase.
- The bot's draw chat text still starts with "QUANTUM RACE" (see ADR-0019).
