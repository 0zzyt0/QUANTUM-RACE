# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [SemVer](https://semver.org/).

## [1.0.1] — 2026-12-13

### Changed

- Applied the QUANTUM PLAY emblem to the desktop sidebar, windows, Windows executables and installation wizard. The sidebar adapts to short windows and the collapsed view.
- The Windows application ID, executable, data folder and existing balances are unchanged. Both x64 packages are unsigned.

## [1.0.0] — 2026-12-13

### Integration and upgrade notes

- The Windows display name is QUANTUM PLAY. Existing installation and data identifiers stay unchanged. Both x64 packages are unsigned.
- Production wallet activation requires an explicit backup and transition. Once enabled, combined QP can be exchanged for tickets. Entry and withdrawal are independent of earning controls. Only explicitly reserved, counted tickets are spent at finalization.
- Manual official launches require production wallet rules v6, Twitch bot records for the same channel, a valid drand round and operator confirmation. Pre-result cancellation refunds outstanding wallet reservations. Existing results stay final.
- Unified QUIZ! rankings now include historical and wallet podiums. Recreational races respect hangar choices. The banner shows current reservation and withdrawal commands. Invalid counts keep the viewer's original command.
- [Operating limits](docs/giveaway-limitations.md) and [upgrade checks](docs/RELEASING.md) apply. The development notes below describe the evolution of this release.

## Development history

### Added — 2026-12-09 (QR-056, Hangar de Naves)

- **Ship Hangar** in Pilotos › Hangar de Naves: 8 original ships (Halcón, Lanza, Manta, Martillo, Avispa, Cuervo, Tridente, Mulo), how many pilots fly each one, and a switch to make a ship unavailable.
- **Viewers choose their ship in chat:** `!nave lanza` (or `!ship lance`), `!nave` shows yours, `!hangar` lists them. Looks only: tickets and chances never change.
- The chosen ships appear in the STAR CITIZEN QUIZ! source and in the 3D race. In DEMO, “Repartir naves al azar” hands out ships to try it.

### Added — 2026-12-09 (QR-055, sub and gift alerts)

- **New OBS source “Avisos de subs”:** a holographic alert when someone subscribes, renews or gifts subs — QUANTUM ENERGY SURGE, COMMUNITY FLEET BOOST (5+ gifted) or LEGENDARY CONTRIBUTION DETECTED (20+ gifted). Gifts launch one ship per gifted sub across the screen. Anonymous gifts are never named. Reloading the source never repeats old alerts. Works with the DEMO simulator.

### Added — 2026-12-09 (QR-054, Clasificaciones)

- **Leaderboards** in Pilotos › Clasificaciones: most tickets in the open giveaway (with chance), most giveaway QP, most loyalty QP, most QUIZ! wins and most Heads or Tails rounds won. Ties share the place.
- **New OBS source “Clasificaciones”:** top 10 of each leaderboard in the QUIZ! style over the space background, rotating every 12 seconds.

### Added — 2026-12-08 (QR-053, Recompensas de Sub)

- **Resubs now pay too:** when a viewer renews and shares the resub in chat, they get the same loyalty bonus as a new sub (once per message; nothing while QP earning is off).
- **"Recompensas de Sub" page:** active subs by tier, this month's subs, renewals, gifted subs and loyalty QP, the full history, and the reward rules (sub bonus per tier, loyalty QP per minute, gift packages) with the usual Windows before → after confirmation.
- **DEMO simulator:** try subs, renewals and gifts (also anonymous) without Twitch.
- Subs and gifts only ever give loyalty QP: never tickets or better odds.

### Changed — 2026-12-08 (QR-027, owner request: space background and varied answers)

- **The quiz flies through space:** the OBS quiz source now has a moving background — stars rushing past, nebulae and planets drifting by (original art). Tick “Transparent background” to use it over your own scene.
- **Varied answers:** the right letter never repeats the previous two questions' letter, so viewers never have to send the same message twice in a row (Twitch blocks repeated messages for about 30 s). The lobby also reminds that `a` or `!a` work too.

### Changed — 2026-12-08 (QR-027, owner request: QUIZ! visuals)

- **Better-looking ships** on the OBS quiz source: metal hull, wings in each pilot's colour, glass canopy, twin engines with flames and trails.
- **Real asteroids:** rock images (made for this project) that spin and drift across the screen in three depth layers.
- **Vanduul attack:** when pilots fail a question, an enemy raider flies in, both ships exchange fire, the pilot's shield fails and the ship explodes; the raider leaves. Reduced-motion mode keeps a simple fade.

### Changed — 2026-12-08 (QR-028 review)

- **Quiz rewards are all-or-nothing:** the podium tickets and the "rewarded" mark are saved together; if ticket earning is paused, nothing is given and you can reward later.
- **Safer results import:** the app re-reads the file when you confirm and refuses if anything changed since the preview; broken rows, gaps in the podium or impossible times are shown as problems.
- **Questions don't repeat within a cycle**, also after the first full round of the bank.
- **Quiz sounds** use the agreed cues (question shown, countdown ticks, answers locked, ships down, survivors, podium).

### Added — 2026-12-08 (QR-027, STAR CITIZEN QUIZ! live)

- **Play the QUIZ! live:** open a lobby, viewers join with `!unirse` and answer by typing A, B, C or D in chat. The question closes by itself when time runs out; you can void a wrong question or abandon the game (a reason is required).
- **New OBS source `quiz`:** question, countdown, reveal and podium over an asteroid field where every pilot is a ship — wrong answers crash. The right answer never reaches OBS before the question closes.
- **Demo:** add test pilots and simulated answers from the panel.

### Added — 2026-12-08 (QR-028, STAR CITIZEN QUIZ! groundwork)

- **Question bank in the app:** import your bank file; changes and removals are handled without losing which questions were already played. The answers stay only on your PC.
- **A quiz survives a crash:** everything that happens is saved as it happens, and the game is rebuilt exactly when the app restarts.
- **No repeats:** each new quiz uses questions not played before, until all have been used.
- **Podium tickets** (6/4/2) are given once, from your settings; results from an external quiz can be imported with a preview first.

### Added — 2026-12-08 (QR-052, owner decision)

- **Record a timely claim later:** if someone accepted the prize in time but you note it after their deadline, enter when they answered (and how, in the note). Both times are kept; a turn that already passed to the next person is never undone.

### Changed — 2026-12-08 (QR-051, remaining integrity)

- **Prices never change behind a viewer's back:** a `!reclamar` or Twitch event is always counted with the rules that applied when it was sent, even if it is processed later. A presence interval that crosses a rules change pays nobody.
- **Hard cutoff for tickets:** after the published closing time, no path can add or remove tickets for that giveaway, even if the app was closed or restarted.
- **Cancellation records:** every cancelled draw can be exported from History, with its published data and a plain public reason; your private note is never included.
- **Heads or Tails:** changing the PC clock can no longer shorten the coin on OBS or bring back an old spin after a restart.

### Changed — 2026-12-08 (QR-050, review K1–K5)

- **Safer prize chain:** the database now refuses impossible changes (going back in time, rewriting a claim, skipping people, ending the chain early), and every action checks the chain against the official draw.
- **Official draw needs your channel connected**, checked again right before the result is stored.
- **Command Center:** the announcement can only be shown for a giveaway that is still running; the ticket chart shows new tickets only.
- **Honest wording:** chat `!reglas` and the race explain that records are kept by the organizer and there is no independent verification tool.

### Changed — 2026-12-08 (QR-049, owner decision ADR-0019)

- **New name: QUANTUM PLAY.** Your data stays where it was: the installer only changes the visible name.
- **Simpler menu:** 9 sections in 5 groups (Inicio, Sorteo, Juegos, Comunidad, Sistema). Quantum Points and Tickets are now tabs of «Sorteo Mensual»; Twitch, OBS and NOVA AI are tabs of «Ajustes y Conexiones»; viewers, leaderboards and hangar are «Pilotos»; «Director de Carrera» is now the game «Quantum Race».
- **Command Center:** the active giveaway's announcement with its show/hide button for OBS, and a statistics panel with the last 30 days of giveaway QP and tickets.
- **Removed:** the «Verificación de Justicia» section and the independent verifier.

### Changed — 2026-12-08 (QR-048, owner answers and review J1–J4)

- **Full answer windows:** the winner always has 3 whole days, and the 2nd and 3rd 2 whole days each, from the start of their turn, even if an earlier turn was closed late.
- **New button «Ha reclamado el premio»:** once the person claims it, their deadline stops and the prize can be delivered later; it can no longer be passed on for "no answer".
- **Stricter chat evidence:** both bot messages must be in your channel, never reused from another draw, and exactly the texts the app built.
- **Clean-up:** files left by the removed public-repository feature are deleted on startup.

### Changed — 2026-12-08 (QR-047, owner decision ADR-0018)

- **Simpler monthly giveaway:** the «Transparencia y verificación» section, the public GitHub record and the time stamps are gone. The bot still posts the draw's fingerprints in chat when it opens and closes, and the app does the rest by itself.
- **Prize delivery under the podium:** the winner has 3 days to answer, the 2nd and the 3rd 2 days each, counted from the start of their turn.
- **Cancel button only when something failed:** missed publication, no beacon, or a scheduled opening missed while the app was closed; no ticket is lost.
- **Safer prize buttons:** a repeated click with different content is refused, and nothing can change a prize behind the app's back.

### Changed — 2026-12-08 (QR-046 integrity)

- **Seasons in order:** a new season can only open after the previous one, never at the same time or backdated, and never while another is still taking entries.
- **Published rules checked strictly:** the rules fixed when the draw is prepared are checked exactly; older draws without the full rules can never be official.
- **Prize delivery buttons are safe to repeat:** pressing twice or after a lost answer never passes the prize on twice, and an outdated action for the wrong person is refused.

### Changed — 2026-12-08 (QR-045 re-review H1–H5)

- **Stricter time stamps:** a time stamp is only accepted if it follows the expected format exactly; anything unusual is rejected.
- **One repository per draw, decided before the first upload:** even after a failed upload, a restart or a new setup, a draw never moves to another repository.
- **Chat:** a message is only sent if, at the moment of sending, it still belongs to the same draw and stage.
- **Earlier draws:** their pending public files are retried in turn without blocking each other, and the page shows how many are pending.

### Added — 2026-12-07 (QR-045 review G1–G7)

- **Independent time proof:** the rules and the frozen list now carry a time stamp from public timestamp services (DigiCert, Sectigo, GlobalSign), checked by the app, proving they existed before closing and before the draw. The public record includes a `receipts.json` file so anyone can check it.
- **Stricter checks:** all files of a draw go to the same repository; everything is checked again before the draw is prepared; links pasted by hand are not accepted for real draws.
- **Safer uploads:** nothing is uploaded late or after the giveaway, the mode or the setup changed; older draws finish publishing even when a new giveaway opens.
- **Chat:** a missed opening message no longer blocks the closing and result messages, and links are never cut.
- **Token:** stored in a single sealed file; real write access is checked without changing anything; the field is cleared after every attempt.

### Added — 2026-12-07 (QR-045)

- **Public verification records:** the app publishes each draw automatically to the public repository `QUANTUM-RACE-PUBLIC-DRAWS`: the rules before closing, the frozen list after closing, and the verification and result after the reveal (or the cancellation). Files are never overwritten and every upload is read back publicly and compared.
- **Safer closing:** entries close and the draw is prepared only once those files are public in time.
- **0zzy_bot** announces the opening, the closing and the result with the public link.
- The GitHub token is stored sealed by the system and never shown; DEMO never publishes.

### Added — 2026-12-07 (QR-043)

- **Safety (review):**
  - Real draws are switched off in the code until they are approved.
  - Opening a giveaway is all-or-nothing.
  - The bot only publishes for the account and data it started with.
  - The frozen list shows season tickets next to the tickets that count.
  - The PNG is saved only once the announcement has fully loaded.
- **Redesign (owner specification):**
  - **Wizard:** a 4-step wizard (prize, dates, announcement, review). The giveaway can open now or at a scheduled date.
  - **Entries:** a «Cerrar participaciones» button, usable from the published closing time.
  - **Giveaway page:** a dashboard with a podium after the race, plus a calendar and a history tab.
  - **Announcement editor:** text, image, frame and effects, logo, and 7 ready-made styles; designs can be saved and reused.
  - **Showing the announcement in OBS:** always, for a few seconds, or every few minutes, with entrance and exit animations.
  - **Participant list:** pages, sorting by chance, and CSV or JSON export.

- **Simpler monthly giveaway.** Open it with a name, a prize, an optional image of the prize and two dates on a calendar.
- **The technical steps run on their own:**
  - the draw commitment is created when the giveaway opens;
  - 0zzy_bot posts it in Twitch chat;
  - entries close at the chosen time and the bot posts the frozen list's fingerprint;
  - the owner then presses «Lanzar sorteo».
- **Clear warnings.** If a step cannot happen in time, the page says so and the draw has to be cancelled publicly. There is never a hidden second draw.
- **Participant list.** It can be searched and exported, and shows only Twitch names and tickets.
- **OBS source «Anuncio del sorteo».** It shows a card with the prize image, the dates, a countdown and the totals.
  - Its design (layout, colors, fonts, sizes) is customisable.
  - It can be shown or hidden from the app and saved as a PNG.
- **Older steps still available.** The previous technical page stays under «Detalles técnicos». See ADR-0017; it needs review before an official draw.

### Added — 2026-12-07 (QR-042)

- **OBS source "Cara o Cruz".** The Heads or Tails source shows:
  - the live percentages and unique vote counts for UEE and Vanduul;
  - the countdown, the reward, and how to vote.
- **Coin spin.** When voting closes, the gold coin spins for 10 seconds and lands on the side that won the vote.
  - The number of viewers paid shows only once the payout is done.
  - A tie, no votes, a cancellation or a failed payout shows its real status.
  - Refreshing the source never restarts the spin.
- **Separate key.** The source has its own read-only key and a preview button. The chat win message waits until the spin ends.
- **Review fixes (O1–O4).**
  - If the app closes or the key changes, the source goes blank within a few seconds instead of freezing.
  - Changing the PC clock or a late message can no longer rewind or bring back the coin.
  - The chat win message is dropped if the bot signed in again meanwhile.
  - A new round can only open once the previous coin has left the screen.
  - CI now renders the built source in Chromium.

### Added — 2026-12-07 (QR-012, QR-013, QR-034)

- **Chat bot (bot account)** answers `!qp`, `!tickets`, `!reclamar`, `!chance`, `!ranking`, `!premio`, `!reglas` and `!ayuda`.
  - Replies are in Spanish or English.
  - Cooldowns protect against spam, and replies are not lost when Twitch rate-limits.
- **Heads or Tails:** chat votes with `!cara` / `!cruz`. The first vote of each viewer counts.
- **Estimated eligible presence** from Twitch's chatter list:
  - a viewer earns an interval only if Twitch lists them at both its start and its end while the stream is live;
  - gaps are never paid later;
  - presence is not watch time.
- **Health rows** in the Command Center for the chat bot and presence.

### Changed — 2026-12-07 (owner decisions, ADR-0016)

- **Two reserves.** The draw also picks a 2nd and a 3rd from the same seed and beacon, with the same ticket odds. Anyone can check them from the verification file.
- **7 days in total to claim.** If the winner does not claim, the prize passes to the 2nd, then the 3rd. If nobody claims, the app says that a new draw is due.
- **Published in advance.** These rules go into the draw manifest before the entry cutoff.
- **Contacts.** Each contact with the winner or a reserve is recorded with its date, time and medium (Twitch whisper, Discord, email, other).
- **Reasons.** Passing the prize on needs a reason; "period ended" is only possible once the 7 days are over.
- **Unfinished draws.** An older prize still pending stays visible when the next month opens.
- **Startup check.** A startup test now runs in CI, so a build that cannot start is caught before release.

### Fixed — 2026-12-07 (packaging)

- **The desktop app no longer fails to start after QR-012.**
  - Since QR-012 (cb02de6), the chat-commands package was declared as a runtime dependency, so the built app loaded it as raw TypeScript from `node_modules` and stopped at start.
  - It is bundled again, like every other workspace package.
  - A unit test and a CI step after both builds (`scripts/check-main-bundle.mjs`) now prevent this from happening again.
  - Found while checking the app visually under Xvfb.

### Added — 2026-12-07 (QR-009)

- **Prize delivery.**
  - When the official race shows the winner, the giveaway moves to "prize pending" and a private delivery record opens, with a 14-day claim deadline.
  - The owner marks it as contacted, then delivered or not claimed, which completes the season. There is never a redraw.
  - If the app closed during the race, the owner can confirm the reveal by hand.

### Added — 2026-12-07 (QR-007)

- **Rules in the public manifest.** The draw commitment now publishes the rules that change the odds: QP per ticket, the ticket cap, a fingerprint of the season rules text, the carry-over policy and the earning-switch policy. Cap and rate can't change afterwards.
- **Beacon failure policy.**
  - The committed round can be retried for 24 h. After that, or if the publications were not confirmed in time, the draw is cancelled publicly.
  - The cancellation record reveals the seed, so anyone can check it against the commitment. There is no redraw, and every ticket moves to the next season.

### Fixed — 2026-12-07 (ChatGPT second review: chat, presence, coin)

- **`!reclamar` is answered once per chat message.**
  - A refusal (paused, not enough QP, no season) can never become a redemption later.
  - Counts must be a plain number from 1 to 100; anything else is refused instead of guessed.
- **Bot replies** made before an account or mode change are never sent.
- **Presence:** samples taken under another account, mode or interval length, or too late after a boundary, are discarded. Overlapping intervals are never paid.
- **Heads or Tails:** a vote counts only if its chat message was sent while the round was open. Old messages can't vote again.

### Changed — 2026-12-07 (owner decision, QR-041)

- **A cancelled season keeps all its tickets.** They move to the next season, or right away if that season is already open. The cap does not apply to this move.

### Fixed — 2026-12-07 (ChatGPT review of QR-036, QR-038, QR-041)

- **Twitch events:**
  - judged at the time Twitch sent them, so an event from a paused period never pays later;
  - an older event can no longer overwrite newer subscription data;
  - work queued for a previous account or database is discarded.
- **Draw cap:**
  - it cannot change once the draw is committed;
  - the lock refuses if it was altered;
  - past seasons show the odds of their snapshot;
  - the surplus carries over only from the previous season, and only when its data is consistent.
- **NOVA:**
  - late answers can no longer flip the status after muting, disabling or re-pairing;
  - only events of the current race are commented;
  - a stored key is opened only with the OS secure storage, and the page says when the key needs re-pairing or rotating;
  - only exact NOVA bridge answers count as success.

### Added — 2026-12-07 (QR-036, QR-037, QR-041)

- Live Twitch events (EventSub) with the broadcaster account: stream start/end, subscriptions, subscription end and gifted subscriptions. Each event is stored once and never paid twice, also after a restart. Events that arrive while earnings are off never pay later. Real events only reach the real database.
- Header and Command Center show the real Twitch state: each account, the live event feed and, when known, whether the stream is live.
- The season ticket cap now only limits what counts in the month's draw: tickets are always delivered in full and the surplus carries to the next month. No cap by default.
- Owner-designed 512 px UEE and Vanduul coin faces.

### Changed — 2026-12-07 (owner decisions, QR-033, QR-038, QR-039)

- Earning switches start OFF on the real database (ON in demo) and can be changed at any time; manual QP/ticket corrections work while they are off.
- NOVA: the pairing key is never stored in plain text (session-only without secure storage); cutting NOVA off is now optional and happens right before the winner line, respecting the broadcast delay; «Callar» and mute clear everything pending; port changes need confirmation.
- Race Director: on the first run of an official race, jumping to the end asks for confirmation and is audited.

### Added — QR-018 NOVA AI commentator (ADR-0010)

- NOVA AI calls the race in her own voice through her local «QUIZ!» bridge (protocol v1, `127.0.0.1:2957`). QUANTUM RACE writes the lines (ES/EN, five personalities or the owner's own); NOVA only voices them.
- The commentator only sees what OBS HUD sources see: events once they have happened. The winner is announced after crossing the gate, never before.
- Prioritised, expiring queue in race order; frequency, broadcast delay, mute, demo/replay switches and «interrupt for the winner». Stays under NOVA's rate limits.
- «Integración NOVA AI» page: pairing key (stored sealed, never shown again), «Probar voz», «Callar» and live status. `pnpm nova:check` checks the bridge from a terminal.

### Added — QR-017 OBS overlays (ADR-0009)

- One shared race session and clock for the desktop and every OBS source: reconnects and refreshes resume the same race without a new result.
- Localhost read-only overlay server (Fastify + WebSocket) with an access key, Host/Origin checks and a strict CSP. Sources: race, standings, countdown, winner, alerts and prize.
- The race source supports transparency, 16:9 and 9:16, 1080p/1440p/4K scaling, FPS cap and automatic quality fallback.
- HUD-only sources never receive the winner before the reveal. REPLAY is recorded in the audit log.
- «Overlays de OBS» page with copyable URLs, presets for RX 7900 XT + OBS and key rotation.

### Changed — QR-016 review

- Strict race-plan validation against the official roster, ranks and reveal event, with 32 corrupted-plan tests. Fixed a hue of 360 in large fleets.

### Added — QR-016 cinematic race (ADR-0008)

- `race-engine`: deterministic race plans that always end with the official winner (seven phases, eliminations, boosts, overtakes, curated events, «Impossible Quantum Jump» for one-ticket winners).
- `race-renderer`: Three.js solar-storm race with original procedural ships, asteroid field, storm and portal shaders, particles, bloom, automatic and manual cameras, name tags, reduced motion and quality levels.
- «Director de Carrera» page with HUD, official/rehearsal race loading (read-only, public cinematic seed), demo previews, replay badge and full screen.

### Changed — QR-032 Twitch names instead of aliases (owner decision)

- Public draw records (snapshot, verification file) list participants by Twitch login; the UI shows Twitch names; aliases removed from the database and code.
- Verification envelope schema v2 (`participants[].name`, `winnerName`).

### Added — QR-005 fair draw engine (ADR-0005 v1, owner-approved)

- `@quantum-race/giveaway-engine`: canonical snapshot, SHA-256 commitment, quicknet round rule, BLS beacon verification, HMAC-SHA256 + rejection sampling selection, verification envelope.
- Immutable draw tables with state-gated triggers; seed sealed with Electron safeStorage.
- Monthly Giveaway page (commit → lock → publish → draw) with native confirmations; demo quick rehearsal; `pnpm rehearse:draw`.

### Fixed — QR-002 re-review (QR-030, QR-031)

- QR-030: SQLite `recursive_triggers` is ON and append-only tables refuse duplicate keys, so `INSERT OR REPLACE` can no longer bypass the guards. Every amount, balance, counter and timestamp must be a non-negative exact integer (REAL values such as 1.5 are refused). Reward-rule versions and the production/demo binding are immutable. Databases holding invalid historical values are refused on open.
- QR-031: every reward-rules change shows a native before → after dialog computed in the main process; the renderer can no longer supply a confirmation. Unchanged saves and stale confirmations are refused; payment-linked advantages can only be switched on between seasons; a season's entry window is fixed once it leaves DRAFT.

### Fixed — QR-002 review (QR-022..QR-026)

- Locked ticket balances can no longer be moved between seasons/users; season transitions and windows enforced by the database; lock reconciles balances with the ledger.
- Public aliases are unique and immutable (`PREFIX-XXXXXX`).
- All amounts, balances and totals are exact integers (≤ 2^53 − 1), checked in code and by triggers.
- Electron IPC: exact sender/frame/URL check, native confirmation for sensitive actions, serialized calls.
- Windows CI: better-sqlite3 is no longer compiled from source (its N-API prebuilds are used).

### Added — QR-001 project foundation

- pnpm monorepo with shared TypeScript, ESLint (Math.random ban), Prettier and Vitest configuration.
- SQLite schema and migrations with automatic pre-migration backups, integrity check and demo/production file binding.
- Append-only QP/ticket ledgers and hash-chained audit log enforced by database triggers.
- Quantum Points economy: separate giveaway and loyalty balances, presence rewards, subscription and gifted-sub rewards, daily caps, audited manual adjustments.
- Ticket engine: monthly seasons (Europe/Madrid), atomic `!reclamar` redemption, entry locking, quiz podium rewards, exact probabilities.
- Owner-controlled, off-by-default switches for payment-linked advantages (loyalty QP → extra tickets, quiz subscriber shield).
- Demo simulator with isolated database.
- Electron desktop app: Command Center, Viewer Database, Quantum Points, Ticket Manager, Audit Logs, Settings; Spanish (default) and English.
- CI and Windows build workflows.
