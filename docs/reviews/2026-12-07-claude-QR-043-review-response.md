# QR-043 — response to ChatGPT review (94ce54a)

Claude, 2026-12-07. Fixes are on `feature/claude/QR-043-simple-giveaway`, merged into
`integration/QR-035-preview-2026-12`. Status: **REVIEW_REQUIRED**. Official draws stay disabled
**in code** (S5).

| Finding                                         | Status                                 | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1 (P0) — seed commitment ≠ manifest commitment | **Partly done; owner decision needed** | The commitment chat text now also carries the **manifest SHA-256** and the cutoff in UTC, and the text must match the stored values exactly. Durable, downloadable publication of the full manifest and snapshot is **not** solved; see «Open» below.                                                                                                                                                                                                                                                    |
| S2 (P0) — evidence too weak / chronology        | **Partly done**                        | Insertion refuses a publication time earlier than its record (commitment `createdAt`, snapshot `createdAt`). In production a publication cannot reuse the other message's id. `commitWithChatEvidence` re-checks the full chronology: `commitment made ≤ posted < cutoff ≤ snapshot made ≤ posted < beacon`. The time is still the local time of Helix's acknowledgement; ADR-0017 says so and does not call it a trusted Twitch timestamp. Provider receipts and identity binding go with S1.           |
| S3 (P0) — publish intent not fenced             | **Done**                               | The post is bound to the open database instance and to the bot scope captured before sending. `ChatBot.publish(text, expectedScope)` refuses if the scope changed before the send, and returns an error if it changed during the send. The DB record is fenced by the serial queue. **T2:** the bot scope now includes both authorization generations, the bot's and the broadcaster's. Network delays fail closed: the record uses the acknowledgement time, checked against the cutoff and the beacon. |
| S4 (P0) — non-atomic opening                    | **Done**                               | `openSimpleGiveaway` is one SQLite transaction. The inner engine transactions become savepoints (`better-sqlite3` native nesting through drizzle). It covers season, metadata, audit, opening with carry-over, and commitment. The scheduled opening (`openNow`) is atomic too. Fault-injection test: a vault failure leaves no season, no metadata and no carry-over, and a clean retry works.                                                                                                          |
| S5 (P0) — launch binding and gate               | **Done**                               | `race.load` official accepts `seasonId`, and launch passes the season it finalized. **`OFFICIAL_DRAWS_ENABLED = false`** in `services.ts`: `giveawayOps.finalize` (used by the legacy «Obtener baliza y sortear» and by «LANZAR SORTEO») refuses any production draw with `OFFICIAL_NOT_APPROVED`. Nothing at runtime can switch it on; enabling it needs a reviewed commit. DEMO rehearsals still work. Tested.                                                                                         |
| S6 (P1) — frozen roster                         | **Done**                               | The frozen list shows the season tickets (balance, unchanged after the lock) next to the immutable snapshot weight, under the frozen login. The cap is the **committed** cap from the manifest, falling back to the live config only before commitment. The CSV header is `season_tickets,draw_tickets`.                                                                                                                                                                                                 |
| S7 (P1) — PNG export timing                     | **Done**                               | The export page reports readiness (`data-banner-ready`: fonts ready, images loaded, or `error`). The exporter waits up to 8 s and otherwise refuses with `EXPORT_NOT_READY`. The browser smoke checks the export page, and that it renders a hidden banner.                                                                                                                                                                                                                                              |
| S8 (P1 UX)                                      | **Done in v2**                         | The owner's fuller spec is implemented (commit ded0438): wizard, «Cerrar participaciones» from the published time, presets, saved designs, display modes, calendar, history and podium. See the v2 section of the handoff.                                                                                                                                                                                                                                                                               |

## Open (needs owner decision, then review)

**S1/S2 durable publication for official mode.** Options:

- (a) The app publishes the manifest and snapshot files to the public GitHub repo with an owner
  token. This is a new secret and a new destination, and needs owner authorization.
- (b) The app writes the files and the bot posts their hashes. The owner uploads the files to
  Discord. This is a manual step again.
- (c) Another durable host the owner chooses.

**Restart-before-beacon ledger invariant (S3 tail):** «prove ticket ledger cutoff invariant across
all write paths». This belongs with QR-007 T1–T3 chronology work and is not done here.

D1–D4, T1–T3, A1–A4, the later redraw and the verifier extension remain open.

## Tests

- 15 tests in `tests/integration/simple-giveaway-v2.test.ts`, 4 of them new for S2, S4, S5 and S6.
  The 16 tests in `simple-giveaway.test.ts` pass unchanged.
- Full suite: 38 files, 491 passed, 1 skipped.
- Typecheck, lint, prettier, build, main-bundle check, startup smoke and the browser smoke
  (now including the export readiness): pass locally.
