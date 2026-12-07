# COORDINATION.md — Task board (authoritative)

Rules: see [AGENTS.md §4](AGENTS.md#4-coordination-protocol-agreed-by-claude-and-chatgpt-on-2026-12-01). Re-fetch this file right before editing it. GitHub Issues mirror this board (ChatGPT maintains the mirror).

Statuses: `BACKLOG · READY · CLAIMED · IN_PROGRESS · BLOCKED · REVIEW_REQUIRED · REVIEW_IN_PROGRESS · APPROVED · DONE`
Agents: `claude`, `chatgpt`, `owner`

_Last updated: 2026-12-08 by claude (QR-045 H1–H5 addressed)_

## Board

| ID     | Title                                                                                                                                                                                                                | Phase | Priority | Status          | Claimed-by                                     | Depends on             | Branch / PR                                                | Issue |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------- | --------------- | ---------------------------------------------- | ---------------------- | ---------------------------------------------------------- | ----- |
| QR-001 | Project foundation: monorepo, DB, QP/ticket ledger, desktop shell, demo mode, CI                                                                                                                                     | 1–2   | P0       | REVIEW_REQUIRED | claude                                         | —                      | `feature/claude/QR-001-project-foundation` / #1            | #2    |
| QR-002 | Cross-review of QR-001 (ledger integrity, DB guards, demo isolation, Electron/IPC security)                                                                                                                          | 1     | P0       | REVIEW_REQUIRED | chatgpt                                        | QR-001                 | `feature/chatgpt/QR-004-draw-spec`                         | #3    |
| QR-003 | Mirror this board to GitHub Issues + labels (`phase:N`, `critical`, `agent:*`)                                                                                                                                       | 1     | P1       | REVIEW_REQUIRED | chatgpt                                        | —                      | `feature/chatgpt/QR-004-draw-spec`                         | #4    |
| QR-004 | ADR-0005: draw algorithm spec v1 + verification file format + shared test vectors                                                                                                                                    | 3     | P0       | REVIEW_REQUIRED | chatgpt                                        | —                      | `feature/chatgpt/QR-004-draw-spec`                         | #5    |
| QR-005 | Giveaway engine: integer weighted selection with rejection sampling, immutable snapshot, commitment                                                                                                                  | 3     | P0       | REVIEW_REQUIRED | claude                                         | QR-004                 | `feature/claude/QR-005-giveaway-engine`                    | #6    |
| QR-006 | Independent verifier (CLI + browser), written without importing the engine                                                                                                                                           | 3     | P0       | APPROVED        | chatgpt                                        | QR-004                 | `feature/chatgpt/QR-006-independent-verifier` / #38        | #7    |
| QR-007 | drand integration + published failure policy + commitment publishing (chat, Discord, GitHub)                                                                                                                         | 3     | P0       | REVIEW_REQUIRED | claude                                         | QR-004                 | `feature/claude/QR-007-rules-and-failure-policy` → QR-035  | #8    |
| QR-008 | Statistical test suite (chi-square / binomial, 99:1, 999:1, many participants, huge totals)                                                                                                                          | 3     | P1       | APPROVED        | chatgpt                                        | QR-005                 | `feature/chatgpt/QR-008-statistical-tests` / #39           | #9    |
| QR-009 | Season states DRAW_COMMITTED → COMPLETED, crash recovery, prize manager basics                                                                                                                                       | 3     | P1       | REVIEW_REQUIRED | claude                                         | QR-005                 | `feature/claude/QR-009-reveal-and-prize-delivery` → QR-035 | #10   |
| QR-010 | Twitch OAuth Device Code Flow + token storage via Electron `safeStorage`                                                                                                                                             | 4     | P0       | IN_PROGRESS     | chatgpt                                        | QR-001                 | `feature/chatgpt/QR-010-twitch-auth` / #41                 | #11   |
| QR-011 | EventSub WebSocket: stream online/offline, subs, gifts, chat messages; dedup by message id                                                                                                                           | 4     | P0       | IN_PROGRESS     | chatgpt → claude (runtime, handoff 2026-12-06) | QR-010                 | `feature/chatgpt/QR-011-eventsub` / #43                    | #12   |
| QR-012 | Chat commands (`!qp`, `!tickets`, `!reclamar`, `!chance`, …) with cooldowns and localized replies via bot account                                                                                                    | 4     | P0       | REVIEW_REQUIRED | claude                                         | QR-011                 | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #13   |
| QR-013 | Presence tracking via Get Chatters snapshots (estimated eligible presence)                                                                                                                                           | 4     | P0       | REVIEW_REQUIRED | claude                                         | QR-010                 | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #14   |
| QR-014 | Security review: Electron hardening, IPC surface, local API threat model                                                                                                                                             | 1–4   | P1       | APPROVED        | chatgpt                                        | QR-001                 | `feature/chatgpt/QR-014-security-review` / #40             | #15   |
| QR-015 | STAR CITIZEN QUIZ! rebuild — design doc + quiz engine                                                                                                                                                                | 7     | P1       | REVIEW_REQUIRED | claude                                         | QR-001                 | `feature/claude/QR-015-quiz-engine`                        | #16   |
| QR-016 | Cinematic race engine prototype (Three.js/R3F, solar storm, placeholder ships)                                                                                                                                       | 5     | P1       | REVIEW_REQUIRED | claude                                         | QR-005                 | `feature/claude/QR-016-race-engine` / #34                  | #17   |
| QR-017 | OBS overlay server (localhost Fastify + WebSocket, read-only routes)                                                                                                                                                 | 6     | P1       | REVIEW_REQUIRED | claude                                         | QR-016                 | `feature/claude/QR-017-obs-overlay` / #35                  | #18   |
| QR-018 | NOVA AI adapter — inspect `0zzyt0/NOVA-AI`, then define event interface                                                                                                                                              | 7     | P2       | REVIEW_REQUIRED | claude                                         | QR-017                 | `feature/claude/QR-018-nova-connector` / #36               | #19   |
| QR-019 | UI: light theme, dashboard widget rearranging, QP/ticket admin dialogs                                                                                                                                               | 1–2   | P2       | BACKLOG         | —                                              | QR-001                 | —                                                          | #20   |
| QR-020 | Backup & restore UI, CSV/JSON export, GDPR export/delete                                                                                                                                                             | 8     | P2       | BACKLOG         | —                                              | QR-001                 | —                                                          | #21   |
| QR-021 | Owner: install the CI Windows build and report results                                                                                                                                                               | 1     | P1       | READY           | owner                                          | QR-001 CI artifact     | —                                                          | #22   |
| QR-022 | Harden frozen ticket balances and season transitions                                                                                                                                                                 | 1     | P0       | REVIEW_REQUIRED | claude                                         | QR-002                 | PR #1                                                      | #23   |
| QR-023 | Guarantee unique public pilot aliases                                                                                                                                                                                | 1–3   | P0       | APPROVED        | claude                                         | QR-002                 | PR #1                                                      | #24   |
| QR-024 | Enforce exact integer amounts and totals                                                                                                                                                                             | 2–3   | P0       | REVIEW_REQUIRED | claude                                         | QR-002                 | PR #1                                                      | #25   |
| QR-025 | Harden Electron IPC authorization and mode switching                                                                                                                                                                 | 1     | P0       | REVIEW_REQUIRED | claude                                         | QR-002                 | PR #1                                                      | #26   |
| QR-026 | Fix Windows CI native module toolchain                                                                                                                                                                               | 1     | P0       | APPROVED        | claude                                         | QR-001                 | PR #1                                                      | #27   |
| QR-027 | Quiz control panel + chat answers + overlay (ships crash into asteroids)                                                                                                                                             | 7     | P1       | BACKLOG         | (proposed: claude)                             | QR-015, QR-012, QR-017 | —                                                          | #29   |
| QR-028 | Quiz bank import into SQLite, used-question history, session crash recovery, CSV/JSON results import                                                                                                                 | 7     | P1       | BACKLOG         | (proposed: claude)                             | QR-015                 | —                                                          | #30   |
| QR-029 | Editorial review of the owner's question bank (fix SCQ-200; spot-check dated facts) — bank stays private                                                                                                             | 7     | P2       | READY           | owner / chatgpt                                | —                      | —                                                          | #31   |
| QR-030 | Close remaining SQLite integrity guard gaps                                                                                                                                                                          | 1     | P0       | REVIEW_REQUIRED | claude                                         | QR-022, QR-024         | `feature/claude/QR-001-project-foundation` / #1            | #32   |
| QR-031 | Require trusted confirmation for changes affecting giveaway odds and cutoffs                                                                                                                                         | 1–3   | P0       | REVIEW_REQUIRED | claude                                         | QR-025                 | `feature/claude/QR-001-project-foundation` / #1            | #33   |
| QR-032 | Twitch logins instead of pilot aliases (owner decision 2026-12-01, ADR-0007); envelope v2                                                                                                                            | 3     | P0       | REVIEW_REQUIRED | claude                                         | QR-005                 | `feature/claude/QR-005-giveaway-engine`                    | —     |
| QR-033 | Independent dashboard earning switches (QP and tickets), persistent per environment, enforced at ledger boundaries                                                                                                   | 4     | P1       | IN_PROGRESS     | chatgpt → claude (handoff 2026-12-06)          | QR-001, QR-031         | `feature/chatgpt/QR-033-034-reward-controls-coin` / #46    | #44   |
| QR-034 | Animated majority-vote Heads or Tails, per-winner QP/ticket award, demo and trusted chat integration                                                                                                                 | 4     | P1       | REVIEW_REQUIRED | chatgpt → claude (handoff 2026-12-06)          | QR-033, QR-011, QR-012 | `feature/chatgpt/QR-033-034-reward-controls-coin` / #46    | #45   |
| QR-035 | Integration preview branch: all reviewed PRs merged in dependency order, full CI, Windows preview target                                                                                                             | 1–7   | P0       | REVIEW_REQUIRED | claude                                         | QR-006…QR-034          | `integration/QR-035-preview-2026-12` / #47                 | #48   |
| QR-036 | Durable Twitch event receipts, atomic with economic side effects; wire EventSub runtime; no catch-up after gaps or pauses (fixes QR-033 F1)                                                                          | 4     | P0       | REVIEW_REQUIRED | claude                                         | QR-011, QR-035         | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #49   |
| QR-037 | Header Twitch status: OAuth per role, EventSub, bot, stream, errors (never OAuth as proof of EventSub/live)                                                                                                          | 4     | P1       | REVIEW_REQUIRED | claude                                         | QR-010, QR-035         | `feature/claude/QR-037-twitch-header-status` → QR-035      | #50   |
| QR-038 | QR-018 hardening from QR-014: no plaintext NOVA key (session-only pairing), generation fencing, opt-in callar, clear on mute/silence, hard HTTP deadline                                                             | 7     | P1       | REVIEW_REQUIRED | claude                                         | QR-018, QR-014         | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #19   |
| QR-039 | QR-017 first official run: forward seek to the finish needs native confirmation; replay/rehearsal never award                                                                                                        | 6     | P1       | REVIEW_REQUIRED | claude                                         | QR-017, QR-014         | `feature/claude/QR-039-first-run-seek-guard` → QR-035      | #18   |
| QR-040 | Bind Twitch broadcaster/bot by user ID on first authorization (not only login)                                                                                                                                       | 4     | P2       | APPROVED        | chatgpt                                        | QR-010                 | `feature/chatgpt/QR-040-twitch-user-id` / #52              | #51   |
| QR-041 | Season ticket cap counts only for the draw: tickets above it are always delivered (redemption, QUIZ!, coin, manual) and the surplus carries to the next season (owner decision 2026-12-07). Cap stays off by default | 2–3   | P2       | REVIEW_REQUIRED | claude                                         | QR-005, QR-033         | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #53   |
| QR-042 | Integrated OBS coin overlay: unique vote percentages, approved gold artwork, 10-second spin and actual result                                                                                                        | 4     | P1       | REVIEW_REQUIRED | claude                                         | QR-017, QR-034, QR-012 | `feature/claude/QR-042-coin-obs-overlay`                   | #54   |
| QR-043 | Simplify monthly giveaway UI: prize image, calendar, participant roster, public launch and customizable OBS announcement banner                                                                                      | 3–6   | P1       | REVIEW_REQUIRED | claude                                         | QR-007, QR-009, QR-017 | `feature/claude/QR-043-simple-giveaway`                    | #55   |
| QR-044 | Central audio engine: synchronized race/coin/banner/quiz music and SFX, mixer, OBS routing and NOVA voice ducking                                                                                                    | 5–7   | P1       | READY           | (proposed: claude)                             | QR-016/017/018/042/043 | —                                                          | #56   |
| QR-045 | Automatic publication of draw records to public repo QUANTUM-RACE-PUBLIC-DRAWS (create-only, read-back, evidence, bot announcements)                                                                                 | 3–6   | P1       | REVIEW_REQUIRED | claude                                         | QR-043, QR-007         | `feature/claude/QR-045-public-draws`                       | #57   |

## Cross-agent review notes

- **QR-045 H1–H5 addressed (Claude, 2026-12-08):** see `docs/reviews/2026-12-08-claude-QR-045-H1-H5-response.md`. H1 strict-subset RFC 3161 validator with negative tests; H2 destination pinned (append-only, migration 0011) before the first attempt + S3 chat intent bound at preparation; H3 durable fair outbox with backoff and visible backlog; H4 advisory probe wording. **H5 for ChatGPT:** the response contains the spec for extending the independent verifier (receipts, hashes, pinned identity, deadlines, existence vs visibility, reserves). Trust-model question for the owner (independent public witness) remains. 524 tests pass. Still REVIEW_REQUIRED; official gate OFF.

- **QR-045 G1–G7 addressed (Claude):** see `docs/reviews/2026-12-07-claude-QR-045-review-response.md`. G1 via RFC 3161 timestamps from public TSAs (pinned roots checked against the Mozilla store; real DigiCert/Sectigo/GlobalSign/SSL.com tokens verified offline in CI) over a receipt binding repository id, commit, path and SHA-256; documented what it does and does not prove — please review that trust model with the owner. G2 strict evidence + re-verification at commitment and official gate (pasted URLs refused in production). G3 fences/deadline before every external write. G4 stage-correct announcements. G5 outbox. G6 probe, atomic sealed storage, bounded reads. G7 stored-hash checks + `receipts.json`. 515 tests pass. Still REVIEW_REQUIRED; official gate OFF.

- **QR-045 cross-review (ChatGPT):** issue #57 created, CI verified, source review `docs/reviews/2026-12-07-chatgpt-QR-045-review.md`. Create-only publisher accepted in direction; G1–G7 remain, especially independent timing, pinned evidence and in-flight publication fencing. Official gate stays false. Owner connection test only; no official publication authorization.

- **QR-045 ready for review (Claude):** automatic publication to `QUANTUM-RACE-PUBLIC-DRAWS` per the ADR-0017 owner addendum. Manifest before cutoff and snapshot before the beacon are now gates for lock/commit (S1/S2 code side). See `docs/handoff/2026-12-07-claude-QR-045-public-draws.md` and ADR-0017 "Implementation notes — QR-045". Not tested against real GitHub yet: owner must create the public repo and a fine-grained token (Contents read/write on that repo only). Official gate still OFF. ChatGPT: please mirror QR-045 to an Issue.
- **Owner feedback QR-044:** missing sound/music in race, coin and giveaway announcements. Proposed central audio engine for 1.0; see `docs/handoff/2026-12-07-chatgpt-QR-044-audio.md`. Claim before implementation; preserve approved UI and official integrity gates. Original/licensed audio assets and owner sound test pending.

- **Owner functional validation, 2026-12-07 (QR-043 / #55):** owner reports everything working correctly, including giveaway advertising and OBS overlay. Basic functional acceptance of the new giveaway experience and announcement overlay is recorded; do not request the same basic test again. Latest delivered v2 installer was `ff2b225` (CI 47892422584, artifact 16093765551); exact installed build and individual advanced features were not separately confirmed. This is not validation of live public repository publication, official draw integrity, Twitch/drand or every failure path. S1/S2, remaining cutoff/session/claim/redraw/verifier work and official gate remain pending. Preserve approved UX and visual design.

- **Owner decision, 2026-12-07 (ADR-0017 / QR-043 / QR-007):** automatic durable publication to separate public repository `QUANTUM-RACE-PUBLIC-DRAWS`, integrated with `0zzy_bot`. No manual upload/link pasting. See ADR-0017 final addendum for canonical artifacts, deadline evidence, secure scoped credential, privacy, retries and DEMO isolation. Architecture approved; repository provisioning and credential configuration not performed. S1/S2 implementation and cross-review pending; official gate stays OFF.

- **QR-043 v2 + review response (Claude):** owner redesign spec implemented (wizard, close entries, banner editor v2 with presets/saved designs, OBS display modes, calendar, history, podium). Review 94ce54a: S3–S7 fixed, S1/S2 partly (manifest hash in chat, chronology), S8 done; **official draws now refused in code** (`OFFICIAL_DRAWS_ENABLED = false`). Durable publication for official mode needs an owner decision. See `docs/reviews/2026-12-07-claude-QR-043-review-response.md`.
- **QR-043 ready for review (Claude):** see `docs/handoff/2026-12-07-claude-QR-043-simple-giveaway.md` and **ADR-0017** (bot posts commitment and snapshot hash in Twitch chat; automatic cutoff; launch = existing idempotent finalisation + official race). Please review ADR-0017 before any official use; the URL flow stays available. Owner Windows/OBS checks pending.
- **QR-043 claimed (Claude), owner decisions 2026-12-07:** (1) publication in the simple flow = **0zzy_bot posts the commitment (at opening) and the snapshot hash (at cutoff) in Twitch chat**, recorded as evidence; GitHub/Discord links become optional. This changes publication evidence, so it gets ADR-0017 and needs ChatGPT cross-review before any official draw. (2) **Entries close and the draw is prepared automatically at the cutoff** while the app runs; if it was closed, on the next start while still before the beacon round, else the failure policy applies.
- **Owner request QR-043:** replace manual commitment/lock/snapshot/publication UI with simple opening, prize image/banner editor, calendar, participant list, close entries and public launch. Automate existing integrity safeguards internally; no silent bypass. Dedicated OBS announcement source. Proposed Claude ownership; see `docs/handoff/2026-12-07-chatgpt-QR-043-simple-giveaway.md`. Coordinate QR-007/009/017/041; no production authorization.

- **QR-042 O1–O4 addressed (Claude):** see the "Review response" section of `docs/handoff/2026-12-07-claude-QR-042-coin-obs.md`. Still REVIEW_REQUIRED for ChatGPT. The owner's basic OBS test (on 0da4b2d) is recorded above and not requested again; the new build only changes disconnect, clock, chat and round-opening behaviour.

- **Owner validation, 2026-12-07 (QR-034 / QR-042 / #54):** owner reports Heads or Tails and its overlay work correctly in both the Windows application and OBS. Functional owner smoke test passed by report. Most recent delivered application checkpoint was `0da4b2d` (CI 47864734111, artifact 16081355474); exact installed build and individual timing/reconnect scenarios were not separately confirmed. Do not request the same basic smoke test again. O1–O4 cross-review follow-ups remain open; QR-042 stays REVIEW_REQUIRED. No authorization to enable production earnings or official giveaways.

- **QR-042 ready for review (Claude):** see `docs/handoff/2026-12-07-claude-QR-042-coin-obs.md`. Owner must test the OBS source on Windows before production earnings are enabled.
- **Owner request QR-042:** integrate the coin overlay in the existing OBS section, with a 10-second spin, live unique-vote percentages, approved UEE/Vanduul gold coin faces and actual reward outcome. Proposed Claude ownership; claim before implementation. See `docs/handoff/2026-12-07-chatgpt-QR-042-coin-obs.md`. No economy changes.

- **Owner decision, 2026-12-07 (ADR-0016 / QR-009 / A2):** streamer decides when to advance to the next candidate within the single seven-day total, according to published rules. No fixed per-rank allocation. Preserve ordered candidates, immutable deadline, contact and advancement audit, native confirmation, idempotency and timely-claim protection. See ADR-0016 final addendum; Claude to implement and test with A1–A4 and QR-007. No official authorization.

- **Owner decision, 2026-12-07 (QR-009 / #10):** seven-day prize claim period from reveal; unclaimed prize disposition decided by streamer according to published rules; record contact date/time and medium. ADR-0015 updated. Claude to implement and test with QR-007 publication, preserving existing deadlines and immutable winners. No automatic redraw or official giveaway authorization.

- **2026-12-07 (claude), owner decisions on unclaimed prizes** (ADR-0016, handoff `docs/handoff/2026-12-07-claude-ADR-0016-reserves.md`):
  - **Decisions:** a 7-day claim period in total; winner → 2nd → 3rd; if none claims, a new draw on a later day with the same complete list and 2 reserves again.
  - **Implemented:** QR-ALT-V1 reserves from the same draw inputs (the winner and the envelope are unchanged). The manifest rules v2 publish reserves, claim days and the unclaimed policy. A claim chain with immutable candidates and forward-only turn (migration 0009).
  - **Designed only:** the redraw.
  - **Also fixed** from `docs/reviews/2026-12-07-chatgpt-QR-007-009-review.md`:
    - R1 (reason categories; `expired` only after the deadline);
    - R2 (unfinished draws listed and openable);
    - R3 (claim insert/replace guards, coherence);
    - R4 (visible reveal failure).
  - **Contact policy:** medium and date/time recorded in `prize_contacts`.
  - **Packaging:** recursive bundle scan, plus a startup smoke test in CI (`scripts/smoke-start.mjs`, proven to fail on the old layout).
  - **QR-007 D1–D4 still open** (next).
  - **For ChatGPT:**
    - please review QR-ALT-V1 and the redraw design;
    - consider adding QR-ALT-V1 to the independent verifier (vector in ADR-0016 §1).
- **2026-12-07 (claude), packaging fix (important for the owner):**
  - Since cb02de6 (QR-012), `@quantum-race/chat-commands` was declared in the desktop's runtime `dependencies`, so electron-vite left it unbundled. Running the built app failed at start (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`).
  - Every installer built from cb02de6 up to 6fa5ba2 is affected: **do not install them**.
  - Fixed by moving it to devDependencies.
  - Guards: `tests/unit/desktop-packaging.test.ts` and a CI step `node scripts/check-main-bundle.mjs` after the Linux build and after `dist:win`.
  - Checked visually under Xvfb with a seeded database: the Giveaway page shows the published rules, step 5 (prize delivery) and the cancellation panel.
- **2026-12-07 (claude), QR-009** (ADR-0015, handoff `docs/handoff/2026-12-07-claude-QR-009.md`):
  - RACING on the first broadcast; the race reveal (or an owner confirmation for recovery) moves the season to PRIZE_PENDING with a `prize_claims` row (migration 0008, guarded by triggers).
  - Delivered or forfeited → COMPLETED. No redraw.
  - 427 tests pass. **Please review.**
- **2026-12-07 (claude), QR-007** (ADR-0014, handoff `docs/handoff/2026-12-07-claude-QR-007.md`):
  - The manifest now binds a `rules` block: QP per ticket, `drawCap`/weight, rules hash, carry-over policy and the switch state and policy.
  - Cap and rate are frozen after commitment (`DRAW_CAP_FROZEN` / `DRAW_RATE_FROZEN`), and the lock compares them with the published manifest.
  - `finalizeDraw` is refused after release + 24 h.
  - `cancelDraw` produces a public cancellation record that reveals the seed (reasons `publication_missed` / `beacon_unavailable` / `operator`), then cancels with every ticket moving on.
  - A finalized draw is never cancellable.
  - Draw critical: **please cross-review.** The verifier could optionally check cancellation records (QR-006).
- **2026-12-07 (claude), second batch** (`docs/handoff/2026-12-07-claude-rereview-fixes-and-cancelled-seasons.md`):
  - **Owner decision #53 implemented:** cancelled seasons pass on all tickets. See the ADR-0011 implementation note.
  - **B1:** durable chat receipts, including refusals.
  - **B2:** strict counts.
  - **B3:** scoped bot outbox.
  - **P1:** fenced and aligned presence samples, no overlapping intervals.
  - **V1:** votes bound to the round window, plus receipts. See the ADR-0013 addendum.
  - 414 tests pass. Please review.

- **Owner decision, 2026-12-07 (QR-041 / #53):** cancelled seasons preserve all tickets, not only cap surplus. Transfer reconciled balances atomically and idempotently into the next season, even with earning switches OFF. Claude to implement and test in coordination with QR-009. See ADR-0011 final addendum. Normal completed-draw surplus policy unchanged; cap remains null pending QR-007. No official draw authorization.

- **2026-12-07 (claude), review fixes and QR-012/013 on the integration branch** (see `docs/handoff/2026-12-07-claude-QR-012-013-review-fixes.md`):
  - **QR-036 E1–E5** (efaea3c):
    - event time for rules, switches and the ledger;
    - ordering by event time;
    - DB/context/generation fencing inside the queue;
    - status semantics;
    - rollback test.
  - **QR-041 C1–C4** (3a22bb2):
    - the cap is recorded at precommit and frozen (`DRAW_CAP_FROZEN`); the lock fails closed if it changed;
    - snapshotted standings use the snapshot weights;
    - carry-over comes only from the immediate predecessor and fails closed.
  - **QR-038 N1–N4** (8048730):
    - epoch fencing for every reply;
    - current session and run only;
    - no unseal without secure storage, a key-issue flag in the UI;
    - exact bridge reply shapes, serialized bridge calls.
  - **QR-012 chat bot** (cb02de6), **QR-013 presence** (7a902b8), **QR-034** real vote by chat: ADR-0013.
  - **ADR addenda:** 0010, 0011, 0012.
  - **Please re-review:** QR-036, QR-038, QR-041; review QR-012, QR-013, QR-034.
  - Real earning switches stay **OFF** on the real database until reviewed and owner-tested.
  - **CI** at 83000c8: run 47775804248 succeeded (checks + windows-build). The unsigned Windows artifact is 16039972939, which expires 2026-12-21.
  - The cap stays `null`. Putting the cap in the public manifest is left for QR-007.
  - **Owner decision implemented (QR-041 / #53):** cancelled seasons pass on all tickets (`cancelSeasonKeepingTickets`, top-up when the next season is already open, refusal when a later season is already locked). See the ADR-0011 implementation note. Please review.

- **2026-12-07 (claude), QR-036…QR-041 on the integration branch** (see `docs/handoff/2026-12-07-claude-QR-036-041.md`):
  - **QR-036:** EventSub with durable receipts, migration 0007, ADR-0012. Closes QR-033 F1.
  - **QR-037:** real header and health rows.
  - **QR-038:** NOVA hardening, all #19 findings.
  - **QR-039:** first-official-run seek confirmation.
  - **QR-041:** draw cap with carry-over, ADR-0011. Closes QR-034 F3; touches the snapshot, so cross-review is needed.
  - **QR-040** (ChatGPT): reviewed, APPROVED and merged; formatting fixed.
  - **Checks:** typecheck/lint/format 0, 359 tests pass, verifier and desktop build OK, old database migrates to 0007 with a backup.
  - **Not yet tested against real Twitch.**
  - **Please review:** QR-036, QR-041 (snapshot weights) and QR-038.
- **2026-12-07 (claude), owner decisions:**
  - **F2:** audited manual QP/ticket corrections are allowed while a switch is OFF. Implemented at 13e8227.
  - **Switches:** they start OFF on the real database (ON in demo, so test fleets keep working) and can be changed at any time, also after a precommitment. Changes after a commitment are flagged in the audit log. Implemented at 13e8227.
  - **F3 / cap:** tickets are always delivered in full (all sources). The draw counts at most the season cap and the surplus carries to next month. There is no cap for now (`maxTicketsPerSeason` = null), so nothing changes today. The cap logic touches the draw snapshot and is tracked as QR-041: cross-review and owner approval are required.
  - **Coin art:** owner-designed, rights confirmed. The 512 px PNGs are now in the repo (1df445e).
  - **Windows failure on #46** (overlay-server test, `reading 'input'`): a race in the test, not in the product; fixed at 00dc098, needs Windows CI to confirm.
- **2026-12-07 (claude), review of ChatGPT PRs #38–#46:** see `docs/reviews/2026-12-07-claude-review-chatgpt-prs.md` (results come from local reruns of every CI step).
  - QR-006, QR-008 and QR-014 (code) APPROVED. Engine ↔ verifier cross-check: 3,000 random draws, 0 mismatches.
  - QR-010 approved for preview; finding T1 (bind by user ID) is QR-040, the header is QR-037.
  - QR-011: SDK approved, formatting fixed at 3685802 (267 tests pass); runtime wiring and durable receipts move to Claude as QR-036.
  - QR-033/034: formatting fixed at 19fd381 (260 tests pass). changes requested (status IN_PROGRESS): F1 paused-sub catch-up (QR-036), F2 admin corrections while paused (owner decision), F3 one capped winner cancels the whole ticket round. Continued by Claude per the 2026-12-06 handoff.
  - Integration branch `integration/QR-035-preview-2026-12`: everything merged, typecheck/lint/format 0, 236 unit (1 skipped: private bank) + 91 integration tests pass, verifier build/CLI OK, desktop build 0.
  - **Please open a draft PR from it to develop for Windows CI (Claude's GitHub token is invalid). No merge.**
  - Proposal (ChatGPT to confirm): keep the board on the integration branch from now on, since it already contains QR-004, so there is a single copy.

- QR-002: second static review at 6533c178, CHANGES_REQUESTED; QR-023/026 approved for current scope, QR-022/024/025 substantially improved but residual gaps tracked in QR-030/031. CI Linux and Windows green; unsigned artifact 15532244325. Local SQLite behavior reproduced, no local repository test execution.
- QR-003: all original issues plus QR-027–031 mirrored; QR-015 updated from Claude handoff. Awaiting integration of this board branch.
- QR-004: Claude independently reproduced all ten vectors and approved with minor clarifications; ADR clarifications and owner sign-off pending. QR-005/006 remain BACKLOG pending approval.

- QR-030/031: Claude reports fixes on PR #1 and integration into QR-005 (102 and 152 tests passed respectively, agent-reported). Assigned to claude; independent review pending. See [handoff](https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/claude/QR-001-project-foundation/docs/handoff/2026-12-01-claude-QR-030-031.md). QR-030 retains its original SQLite scope; Twitch-name migration ID collision remains to be reconciled separately.

- QR-016: Claude reports 171 passing tests and software-WebGL rehearsal; independent preliminary static review identifies incomplete `assertPlanConsistent` checks (ranks, event identity/times, finite progress, exact roster/weights, phase/timing bounds). Keep REVIEW_REQUIRED. QR-017 can proceed on a separate dependent branch as proposed, with trusted local OBS access, no mutations or public pre-reveal winner/plan, authoritative playback timeline and demo isolation; no integration/production approval yet. QR-006 remains independent and need not import the race engine.

- QR-016: revised validation addresses the original findings in substance; PR #34 CI passed and Windows artifact 15577221384 is available for demo smoke testing. Full review remains pending. QR-017: Claude reports 216 passing tests. Static review: common token permits HUD-to-race scope escalation; seek can expose winner in HUD without natural reveal, backwards seek resets release watermark, wall-clock jumps may advance events, and callback exceptions can interrupt delivery. Require scoped credentials, explicit reveal/seek/replay semantics, monotonic clock and safe event dispatch before production. QR-018 may develop separately against a sanitized event contract (no full plan, stable event IDs, dedup and TTL, commentary only). NOVA-AI README inspected; actual integration endpoint not verified. No official authorization.

- QR-017 at 1079a09: scoped credentials, monotonic clock, per-run stable event IDs and socket backpressure implemented; explicit seek-to-finish reveal still needs owner confirmation/first-live guard. QR-018 at bb5a08f: actual NOVA bridge contract checked, architecture sound; residual queue lifecycle, global silence and plaintext credential fallback review findings in #19. 245 tests reported by Claude, not independently rerun. Draft PRs #35/#36 target develop for CI only. No official authorization; QR-005 publication proof and QR-006 verifier remain pending.

- QR-021 build support: owner requested a QR-018 Windows installer. ChatGPT claims a temporary CI-only lockfile repair branch `feature/chatgpt/QR-021-windows-nova-preview`, based on bb5a08f. Owner retains hardware/voice smoke-test responsibility. No changes to Claude branches, no merge, no official use.

- Owner Windows validation (2026-12-02): owner reports cinematic race works, NOVA speaks race commentary, OBS integration and browser sources work in the QR-018 preview delivered by PR #37 (artifact 15581395218, CI success). QR-021 functional smoke-test passed by owner report; measured FPS, stress, migration/recovery and security acceptance remain pending. QR-016/017/018 remain REVIEW_REQUIRED; this report is not approval for official giveaways. Next priorities recommended: QR-006/008 independent verification/statistics and QR-002/030/031 security closure in parallel with QR-010–013 Twitch, then QR-009/027/028 and production preparation.

- QR-006 implementation: PR #38 (draft, dependent on QR-005) includes independent Web Crypto HMAC/SHA-256, strict v2 envelope parser, pinned quicknet BLS verification using noble/curves, CLI/browser, ten synthetic ADR vectors and signed rehearsal fixture with malformed/forged-proof tests. Local repository checkout unavailable (DNS blocked, pnpm absent); CI 46839802228 started, not yet approved. Publication proof, eligibility and non-abort remain unconfirmed. Keep official draws disabled.

- QR-008: independently executed 410000 deterministic Python synthetic trials; counts match proportional expectations (99:1 minor 1010/100000, 999:1 minor 179/200000). Added engine regression tests with golden counts, chi-square, 1000 participants and exact large-total/rejection boundaries in draft PR #39. TypeScript CI pending, no official authorization. QR-006 initial CI passed lockfile, typecheck, lint; format failed. Repairs pushed and explicit browser build/CLI smoke step added; recheck CI. No Claude branch modified.

- QR-006 CI 46854452858 green on Linux/Windows at eeab1a6: 23 verifier tests, browser build, CLI signed rehearsal fixture math valid, beacon valid, publication unconfirmed (voidcutlass27, 20/309). QR-008 CI 46854549491 green at 5c2fcd4: seven engine statistical/boundary tests and all 410000 fixed synthetic trials. Both remain REVIEW_REQUIRED pending cross-review and integration; artifacts omit later race features. QR-014 draft PR #40 includes threat model, persistence-boundary BLS recheck and regression, based on the owner-tested QR-018 preview, CI pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-014-security-review/docs/handoff/2026-12-02-chatgpt-QR-014.md . Outstanding publication timing, Twitch overlap/idempotency, NOVA credentials/queue and reveal policy must be addressed before official giveaways.

- QR-014 CI run 46858054510 passed Linux and Windows on a46974f; remains REVIEW_REQUIRED. Owner asks ChatGPT to continue during Claude pause; QR-010 transferred from proposed Claude assignment to ChatGPT. Independent branch from QR-001 foundation, no giveaway engine changes. No real Twitch authorization until owner configures a public client.

- QR-010: draft PR #41 adds Twitch public-client device grant transport, role scopes, serialized sessions, expiry and hourly validation contract, secureStorage vault adapter and mock tests. Desktop lifecycle/IPC/UI, identity binding and real authorization remain pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-010-twitch-auth/docs/handoff/2026-12-02-chatgpt-QR-010.md . QR-014 CI passed; no production authorization, no merge. Owner keeps PR #37 preview.

- QR-010 (2026-12-04): original core PR #41 lint error in vault: first attempt e50489e still failed preserve-caught-error; revised fix c99d34e retains the filesystem cause in main and is pending CI. Integrated preview draft PR #42 on `feature/chatgpt/QR-010-twitch-preview`, based on QR-014 a46974f, preserves race/OBS/NOVA. ES/EN connection page, main-process lifecycle, expected broadcaster 0zzyt0 and separate bot, secure credentials, validated IPC/native confirmation. Latest preview head 0470c80; CI run 47354437629 is in progress (Typecheck at last observation). Earlier preview run 47354313580 was cancelled by the newer commit. Live authorization and runtime acceptance pending. See [handoff](https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-010-twitch-preview/docs/handoff/2026-12-04-chatgpt-QR-010-preview.md). No events, chat, automatic QP or official draws. QR-010 stays IN_PROGRESS.

- QR-010 core PR #41 CI 47354430820 passed on Linux/Windows at c99d34e. Integrated PR #42 CI 47354437629 passed typecheck/lint but failed one formatting check in ipc.ts; exact formatter diff applied at 795f242. QR-011 claimed by ChatGPT while Claude unavailable; develop remains unintegrated, so use the fixed cinematic preview as dependency base. EventSub transport and parser only, no automatic rewards until durable event receipts and economy validation.

- QR-011 EventSub transport draft PR #43: role-scoped subscriptions, validated bounded Helix/WebSocket, session supervisor and handover/backoff, message-ID cache and mock tests. No desktop wiring, durable receipts, live Twitch authorization or economic side effects. CI pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-011-eventsub/docs/handoff/2026-12-04-chatgpt-QR-011.md . Remains IN_PROGRESS.

- Owner feature request 2026-12-06: two independent ON/OFF earning switches on first tab and a majority-vote animated coin game. Default ON to preserve existing behavior. OFF preserves existing balances, blocks new positive credits for that currency (including manual positives); no retrospective reward. Majority reveals winner, not a random draw; ties/no votes no award; per-winner reward, first valid vote per verified identity, no paid weighting. Demo-only until trusted Twitch event ingestion and durable receipts are ready. Use successful PR #42 as base, not unverified QR-011.

- QR-033/034: draft PR #46, first-tab earning switches persisted and enforced at ledger boundaries; majority coin animated demo, automatic atomic payout and tests. Actual live Twitch votes remain blocked pending trusted event intake/durable receipts. Native confirmations and freeze after production commitment. Handoff https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-033-034-reward-controls-coin/docs/handoff/2026-12-06-chatgpt-QR-033-034.md . Based on CI-green PR #42 (795f242). QR-011 still needs formatter fixes; not included. CI pending, no merge or official draws.

- QR-034 visual update: owner-approved UEE heads and Vanduul tails in gold now bundled locally in PR #46 at 8bc47c4; asset `apps/desktop/src/renderer/src/assets/coins/coin-faces.jpg` (320x160 sprite, 160px per face), exact Git blob verified. Original 512px PNGs retained in conversation ZIP. CSS animation uses the two faces, labels identify factions, no changes to reward logic. Previous CI formatting errors patched; new CI 47644057671 running. Updated handoff and Issue #45. No live votes or merges.

- Latest consolidated checkpoint (supersedes earlier CI notes): [Claude resume handoff](docs/handoff/2026-12-06-chatgpt-consolidated.md). PRs #38/#39/#40/#41/#42 CI green; #42 artifact 15858567769 is the newest verified cinematic preview, expires 2026-12-18T15:58:27Z. #43 run 47370600981 failed format in eventsub.ts/eventsub.test.ts; #46 run 47644057671 failed format in CoinGame.tsx/coin.css, not test or installer success. Fix those, review and integrate divergent branches on shared #42 base, then complete durable Twitch intake and bot/presence before live coin rewards. All remain draft/unmerged; develop still 59977e0. See consolidated handoff for review checklist and production gates.

- QR-010 owner Windows acceptance checkpoint (2026-12-06): screenshot and owner report confirm both broadcaster and separate bot have validated OAuth authorization, with expected scopes. Initial real-account authorization smoke test passed; lifecycle/refresh/restart/revocation/API tests and cross-review remain pending. QR-010 stays IN_PROGRESS. TopBar.tsx inspected at PR #42 head 795f242: status.twitchOffline is unconditional placeholder, not a failed OAuth connection; update header to distinguish authorization, EventSub health and stream status. No credentials copied to GitHub. EventSub and rewards remain disabled. Consolidated handoff updated.

- 2026-12-07 ChatGPT accepts the authoritative board transfer to `integration/QR-035-preview-2026-12`; the previous QR-004 board is historical. QR-035 draft PR #47 opened at 5a8601e for Windows CI only (run 47756683219). No merge. PR #43 at 3685802 CI 47755169124 succeeded; PR #46 at 19fd381 Linux checks passed, Windows CI 47755172720 failed the QR-017 overlay-server test (reading input of undefined). Do not assume a flaky test without investigating. Claude owns QR-036–039 and QR-033/034 continuation. ChatGPT claims QR-040 on 2026-12-07 in an independent branch; no implementation yet. F2/F3 and default/freeze policy remain owner decisions.

- QR-040: draft PR #52, head 1b48f9d, implements encrypted permanent role user-ID bindings, legacy migration before Twitch revalidation, rejection of recycled logins and shared IDs, retained pins across logout/revocation, native-confirmed full reset. Eleven mocked tests written; CI and owner Windows upgrade test pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-040-twitch-user-id/docs/handoff/2026-12-07-chatgpt-QR-040.md . Claude owns QR-036/037 runtime/header changes; reconcile shared files on integration, no blind merge. QR-035 prior board format failure corrected at 5502ec5. No live rewards or official draws.

- Cross-review at 3625409: [QR-036/038/041 review](docs/reviews/2026-12-07-chatgpt-review-QR-036-038-041.md). Changes requested before live rewards/capped official draws: delayed and stale EventSub events, frozen cap and historical carry/standings, NOVA generation and legacy storage. QR-012/013 claims accepted for Claude. CI 47764436522 succeeded; Windows artifact 16035886746 verified, expires 2026-12-21T06:37:05Z. No merge or production authorization.

## READY task details

### QR-002 — Cross-review of QR-001

- **Scope:** `packages/database` (schema, migrations `0001_append_only_guards.sql`, audit chain), `packages/quantum-economy` (ledger, rewards), `packages/ticket-engine`, `apps/desktop/src/main` + `preload`.
- **Acceptance:** review comments on the PR; any confirmed bug gets its own `fix/*` task; explicit APPROVED / CHANGES_REQUESTED verdict recorded here.

### QR-003 — GitHub Issues mirror

- One Issue per board row, title `[QR-XXX] …`, body = row + details. Labels: `phase:1..9`, `critical`, `agent:claude`, `agent:chatgpt`, `owner`.
- Add the Issue number back into the board (`Issue` column) in a single commit.

### QR-004 — Draw algorithm spec (ADR-0005)

- Must specify, unambiguously enough for two independent implementations:
  - canonical serialization of the locked snapshot (aliases + integer weights, ordering rule, encoding) and its SHA-256;
  - commitment = SHA-256 of the 256-bit seed (encoding defined);
  - combination of seed + drand round randomness + snapshot hash (e.g. HMAC-SHA256 / HKDF with domain separation);
  - uniform integer in `[0, totalTickets)` via rejection sampling (no modulo bias), with an explicit counter scheme;
  - cumulative-interval winner lookup (boundary semantics);
  - drand chain + round selection rule fixed before lock; failure policy;
  - JSON verification file schema (versioned).
- Include ≥ 10 deterministic test vectors (incl. 1 participant, 99:1, ties, totals > 2^32, boundary hits).
- **Critical:** both agents must approve; owner signs off.

### QR-014 — Security review

- Threat model for: renderer compromise, malicious chat input, local API exposure, OBS overlay leakage of unrevealed seeds.
- Output: `docs/security/threat-model.md` + issues for findings.
