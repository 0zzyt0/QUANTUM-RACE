# Handoff — SQP-033 Quantum Race live desktop console

- Agent: Claude · 2026-12-21 Europe/Madrid
- Branch: `feature/claude/SQP-033-race-console` (from `develop` `21dc977`)
- Assignment: the owner asked Claude to build the console while Gemini is paused. Gemini can polish the visuals later.

## What changed

**Rust (no change to money or rules).**

- `suit-games` `Race::standings()` gives the current order: finished ships by rank, then by distance. Each row has its progress (0–1000), turbos left, turbo, shield, respawning and finish rank.
- The desktop `race_get_state` returns those rows as `standings`, with display names and ship ids and no viewer ids. They are empty in the lobby and after the race ends: from then on, the paid places are `race.podium`.

**IPC.** `RaceState.standings` and `RaceStanding` are in `src/ipc/race.ts`. The shared fixture `tests/fixtures/suit-race-ipc.json` is checked by both Rust and Vitest.

**Console (`apps/suit-desktop/src/pages/RacePage.tsx`).** It polls `raceIpc.getState()` every second while the page is visible, the same way as Cara o Cruz.

- **Open:** system, route 1–5, length (60/90/120/150 s), prize (QC, Tickets or La Caja with a label), entry fee and entry time. Only while live and with no race in progress.
- **Lobby:** the pilots who joined, and a timer to the close of entries.
- **Countdown and race:** a timer to the start, then the live standings with turbo, shield, respawn and finish rank.
- **Finished:** the podium as Rust paid it. A skipped winner shows "no prize".
- **Cancelled:** the reason and the number of refunds.
- **Cancel:** with confirmation. Rust refunds every fee.

**Helpers (`src/components/raceLiveModels.ts`).**

- The form check uses the same bounds as Rust `check_config`, including "the fee must be lower than a QC prize".
- Errors map to texts, as on the Cara o Cruz page; there is one text per end reason.
- The lobby and countdown timers are measured against `serverNow`.

**Texts:** Spanish and English. The old rehearsal texts and scenarios are gone from this page; `createRacePreviewScenario` stays in `arcadeGiveawayModels.ts` with its tests.

**CSS:** an icon inside a chip stays on the text line.

## Checks

- Rust: 344 passed; Clippy 1.100 and fmt clean.
- `pnpm check`: 822 passed, 1 skipped.
- Checked in a browser with a mocked backend: lobby, running, finished (with a skipped winner) and cancelled.
- Not tried in the real app with a live Twitch stream.

## Review

- **Muse:** independent review.
- **Owner:** approval to merge.
