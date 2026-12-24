# DEVELOPMENT_STATUS.md

_Last updated on 2026-12-24 by Claude (SQP-080 EventSub integrity reasons in review)_

[QR-069 handoff and branch inventory](docs/handoff/2026-12-21-chatgpt-QR-069-repository-cleanup.md) records the v1 issue and branch cleanup. [ADR-0024](docs/adr/0024-quantum-race-protocol.md) documents the existing SUIT Race protocol in draft for review. The cleanup leaves both application versions unchanged.

## SUIT - QUANTUM PLAY! (Rust/Tauri 2) — started 2026-12-14

[ADR-0023](docs/adr/0023-suit-rust-architecture.md) (Accepted) defines the architecture and the split between the agents: Claude, ChatGPT and Gemini, with Muse as independent reviewer since 2026-12-16. As of 2026-12-21 ChatGPT and Claude are active and Gemini is paused by the owner.

**In `develop` (2026-12-21):**

- **Foundation:**
  - SQP-001/002 (#84): the workspace, the v1-compatible SQLite layer and the Tauri shell;
  - SQP-003 (#85): `suit-economy`, with the wallet, eligibility, quarantine and `!canjear`.
- **Chat:** SQP-004 `suit-commands`, with `!cartera` and `!canjear`, receipts and the live-only gate.
- **Twitch:**
  - OAuth (#83) and whispers (#87);
  - Helix, EventSub and bot switching (#92, #98);
  - stream state and chatters (#100);
  - the live gate from EventSub (#106).
- **Economy:**
  - earning settings, editable in Settings, earned only while live (#97, #104);
  - presence QC from chatters, SQP-009 (#111).
- **Overlay:** the OBS server (#99) and the overlay views and renderers (Gemini: #90, #96, #101, #113).
- **Giveaways:** the draw engine SQP-023 (#109) and [SQP-049](https://github.com/0zzyt0/QUANTUM-RACE/pull/144) now include persistence, wallet operations, live `!registrar`, the desktop console and OBS.
- **Games:**
  - ADR-0023 §9 rules and the `suit-games` Coin engine, SQP-025 (#112);
  - Cara o Cruz end to end: desktop wiring SQP-028 (#116), live console and overlay SQP-029 (#117), 3D PBR coin overlay SQP-030 (#118) and the SQP-028b follow-up (#119);
  - the Quantum Race engine in Rust, SQP-032 (#121): `proto: 1` contract, live simulation, `!unirse` / `!turbo` with receipts, exactly-once refunds and podium payouts, and the desktop host. `suit-games` now holds the Coin and Race engines;
  - the Quantum Race 3D overlay presentation, SQP-031 (#120, with Claude's five review fixes via #124): Three.js PBR stage drawing the authoritative Rust simulation, 2D fallback retained. Gemini polishes the visuals when it returns;
  - the QR-065 Windows wallet migration test-fixture speed-up (#114): legacy SQLite fixture setup batched in one transaction, production code unchanged;
  - the desktop consoles (Gemini: #105, #107, #108, #110), in rehearsal mode until each backend lands.

  - [Live Quiz, SQP-034, #131](https://github.com/0zzyt0/QUANTUM-RACE/pull/131) connects Rust, Twitch chat, desktop and OBS with automatic progression.

**In review:**

- [SQP-080](docs/handoff/2026-12-24-claude-SQP-080-eventsub-integrity-reasons.md), every EventSub integrity rejection in `protocol.rs` names its invariant (`eventsub_*` reason, plus the event kind, the static field name or a clock delta `ageMs`/`aheadMs`); no payload values. In review.
- [SQP-078](docs/handoff/2026-12-24-claude-SQP-078-subscriber-cursor-opaque.md), the Twitch pagination cursor is treated as opaque: no alphabet or 2048-byte filter, only a 64 KiB runaway bound; a refusal logs counts only (bytes, chars, whitespace/control/non-ASCII, pages, rows, total) and roster completions are now logged at INFO with the widest cursor size. Merged in #174 (`c89908c`).
- [SQP-076](docs/handoff/2026-12-24-claude-SQP-076-subscriber-cursor.md), subscribers sync tolerates Twitch's trailing `GET /subscriptions` cursor (repeated cursor, or pages with nothing new past the end) only when the rows already match `total` within the SQP-073 tolerance; otherwise it fails with a specific static reason and keeps the stored roster. Merged in #172 (`eaabe13`).
- [SQP-074](docs/handoff/2026-12-24-claude-SQP-074-boot-state-order.md), the main window opens only after `AppState` is registered, which removes the repeated `app_get_status: state not managed` WARN while a production profile is installed. Merged in #171 (`c1ab3cd`).
- [SQP-072](docs/handoff/2026-12-23-claude-SQP-072-diagnostic-log.md), persistent diagnostic log: non-blocking, rotating, secret-free, exportable from Settings (LOG-09); covers session, live gate, Twitch status, chat commands, economy, games, giveaways, alerts, Discord, OBS and IPC/UI errors. Merged in #169 (`ed4bef6`).
- [SQP-064](docs/handoff/2026-12-23-claude-SQP-064-viewers-blacklist.md), viewer list and editable blacklist (v1 parity, audited) with IPC and a Home panel. Merged in #161 (`6df6103`).
- [SQP-062](docs/handoff/2026-12-23-claude-SQP-062-balance-admin.md), balance administration: audited manual QC/Ticket adjustments and resets (Tickets reset demo-only) with IPC and UI in the viewer panel. Merged in #159 (`d756ff9`).
- [SQP-061](docs/handoff/2026-12-23-claude-SQP-061-earning-switch.md), the QC and Tickets earning switches: audited setter, IPC and Settings UI, so a production or imported profile is no longer paused with no way out. Merged in #158 (`fee2d1a`).
- [SQP-057](docs/handoff/2026-12-23-claude-SQP-057-roulette-entrants.md), real chat names on the OBS giveaway roulette: the snapshot carries the drawn entrants (names and weights, no ids) once drawn. In review.

- [SQP-049](docs/handoff/2026-12-22-claude-SQP-049-giveaways.md), giveaways in Rust, **merged** in [#144](https://github.com/0zzyt0/QUANTUM-RACE/pull/144) (`1d09cea`): migration 0027, `!registrar`, the host, the console and the OBS view. The [live validation checklist](docs/testing/2026-12-22-live-validation-checklist.md) (SQP-052) covers it, with Mining and DataHack; Aaron validated it live on 2026-12-22 ("PRUEBA OK", [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966578922)).

- [SQP-047](docs/handoff/2026-12-22-claude-SQP-047a-minigame-lobby.md), Minería Loca in Rust, **merged** in #141 and #142 (`2157230`). It is not yet verified in a live stream.
  - [#141](https://github.com/0zzyt0/QUANTUM-RACE/pull/141), SQP-047a, **merged** (`8efecea`): the shared minigame lobby and entry fees (`suit_games::lobby`, `suit_games::entry`). DataHack (SQP-048) builds on it. Muse's notes on it (a charge check in `refund_fee`, and docs) ship in #142.
  - [#142](https://github.com/0zzyt0/QUANTUM-RACE/pull/142), SQP-047b, **merged** (`2157230`): the engine, the chat (`!unirse`, `!1`…`!6`), the desktop host and IPC, the live console and the OBS snapshot.
  - Not yet verified in a live stream.

**In review:**

- [DataHack, SQP-048](docs/handoff/2026-12-22-chatgpt-SQP-048-datahack.md) connects private manual or random words, two lives, Twitch receipts, the wallet, desktop and OBS, **merged** in [#143](https://github.com/0zzyt0/QUANTUM-RACE/pull/143) (`caad72c`). A real stream test remains open.
- [SQP-041](docs/handoff/2026-12-22-chatgpt-SQP-041-quiz-winner.md) updates Quiz to one full prize for the first eligible survivor and free or QC entry. The console can reuse a deferred prize. Independent review and live Twitch/OBS verification remain open.
- [SQP-050](docs/handoff/2026-12-22-chatgpt-SQP-050-v1-import-design.md) proposes profile switching, v1 import and recovery in [#145](https://github.com/0zzyt0/QUANTUM-RACE/pull/145). Disposable database tests cover snapshot consistency, wallet continuity and the new giveaway tables. The design merged in #145.
- [SQP-054](docs/handoff/2026-12-22-chatgpt-SQP-054-v1-inspector.md) adds a read-only Rust library for v1 source checks. It reports outstanding games, giveaways and prizes without modifying the source. Destination checks, recovery, actual import and operator controls remain pending.
- [SQP-058](docs/handoff/2026-12-23-chatgpt-SQP-058-v1-import.md) adds Windows profile controls, v1 import, empty production setup and recovery in [draft #153](https://github.com/0zzyt0/QUANTUM-RACE/pull/153). Depends on #149. Separate Muse review and owner approval required.

**Owner rules recorded 2026-12-16:**

- Coin is a majority vote.
- A stream drop cancels a game and refunds its entries.
- An ineligible monthly-giveaway entrant forfeits their Tickets.

**Not released:** nothing in SUIT is released yet. v1.0.1 below remains the shipped product.

## SQP-023 — Giveaway draw engine (merged in #109)

[#109](https://github.com/0zzyt0/QUANTUM-RACE/pull/109) implements free public and Ticket-weighted monthly selection in Rust. [Format and validation](docs/handoff/2026-12-15-chatgpt-SQP-023-giveaway-draw.md). Claude reviewed the engine. All six independent cases match Rust. Merged with owner approval on 2026-12-16. The desktop still uses rehearsal data. Database guarantees, wallet operations and host integration are separate work.

## SQP-007b — Stream state and chatters in develop

[Host contract and tests](docs/handoff/2026-12-15-chatgpt-SQP-007b-stream-state-chatters.md). The Twitch backend restores stream receipts, checks Helix on startup, reconnect and every two minutes while live, and reads the chat roster. #100 handles delayed offline notices across restarts. #104 addresses concurrent SQLite writes and #106 connects desktop EventSub observations to the live gate. Presence credits and a controlled live check remain separate.

## SQP-007 and SQP-006c — Twitch backend

[PR 92](https://github.com/0zzyt0/QUANTUM-RACE/pull/92) adds verified user and stream lookups, paginated roster refresh, ten EventSub topics and atomic receipts. Both profiles accept live Twitch with separate credentials and databases. The explicit bot switch verifies the replacement before changing the binding. SQLite contention retries are limited to transaction setup. [Host contract and test evidence](docs/handoff/2026-12-14-chatgpt-SQP-007-helix-eventsub.md). Claude reviewed both revisions. Desktop and UI wiring for bot replacement, EventSub host integration, economy effects and live checks remain pending.

## SQP-006b — Twitch whispers in review

[PR 87](https://github.com/0zzyt0/QUANTUM-RACE/pull/87) adds the bot whisper transport for SQP-004. It depends on #83. The [handoff](docs/handoff/2026-12-14-chatgpt-SQP-006b-whispers.md) covers rate limits and caller behavior. Router wiring and live verification remain pending.

## SQP-006 — Twitch OAuth in review

[Draft PR 83](https://github.com/0zzyt0/QUANTUM-RACE/pull/83) integrates Rust device authorization, identity binding, a serialized TokenSource and a Windows credential adapter into the #84 workspace. [Test evidence and limitations](docs/handoff/2026-12-14-chatgpt-SQP-006.md). Claude reviewed the initial integration. A temporary validation outage now retries without consuming a second device code. Rejected grants get a best-effort revocation. Desktop wiring and live validation remain pending.

## 1.0.1 — Desktop and Windows package artwork

[Branding handoff](docs/handoff/2026-12-13-chatgpt-QR-067-branding.md) covers the local window and sidebar images and Windows wizard assets. Install and data identities remain stable. See [PR #78](https://github.com/0zzyt0/QUANTUM-RACE/pull/78) for build verification.

## 1.0.0 — Windows x64

The [consolidation handoff](docs/handoff/2026-12-13-chatgpt-QR-066-release.md) supersedes the older checkpoints below. The operator approved integration and a draft release conditional on green tests and review. Use [PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) for checks and [release instructions](docs/RELEASING.md) for installation, limitations and manual validation. Windows packages are unsigned.

## QR-065 — Wallet migration test on Windows

[PR #114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) reduces disk syncs during legacy fixture setup. [Local comparison](docs/handoff/2026-12-15-chatgpt-QR-065-wallet-fixture.md). Production code and test limits are unchanged.

## QR-065 — Draft PR #76

**Current status.** Owner authorized [manual production launches](docs/handoff/2026-12-13-chatgpt-QR-065-official-launch.md) for permanent wallet giveaways. Patch edd9a76 passed independent static review and 114 targeted tests. Version 6 rules, confirmed chat publications and drand remain mandatory. Earlier entries below describe prior builds. See draft PR #76 for final CI and Windows package evidence.

The [migration rehearsal](docs/handoff/2026-12-12-chatgpt-QR-065-migration-isolation.md) led to e51a19b. Linux and Windows CI #385 passed on 3e13d20. The [wallet review](docs/handoff/2026-12-12-chatgpt-QR-065-wallet-review.md) led to bf76928. Independent DEMO review, the Linux desktop build and local pnpm check passed with 644 tests and one optional skip. Windows CI #387 also passed and the owner reported that build worked.

The [offline Twitch rehearsal](docs/handoff/2026-12-12-chatgpt-QR-065-twitch-rehearsal.md) in c31e405 passed independent review and 657 tests locally with one optional skip. CI #388 passed on Linux and Windows.

The owner confirmed real channel and bot connections, a successful `!qp` reply and viewer command use on the installed version. [Channel diagnostics and stream recovery](docs/handoff/2026-12-12-chatgpt-QR-065-twitch-check.md) in 2d67bb8 passed 50 focused tests and independent static review. See draft PR #76 for full CI and package evidence. At this checkpoint the permanent wallet stayed in DEMO.

CI #389 passed with 663 tests per platform and one optional skip. The subsequent [subscription and OBS rehearsal](docs/handoff/2026-12-12-chatgpt-QR-065-sub-alert-rehearsal.md) in 65f989c passed 64 focused tests. Independent review cleared the two OBS fixes. The automated rehearsal used synthetic Twitch notifications. CI #390 passed on a42df79 with 666 tests per platform and one optional skip.

The [owner confirmed](docs/handoff/2026-12-12-chatgpt-QR-065-sub-alert-rehearsal.md#owner-acceptance) real subscription delivery, alerts in OBS Studio and connection recovery. The [owner approved the permanent wallet](docs/handoff/2026-12-12-chatgpt-QR-065-wallet-review.md#owner-approval-and-production-readiness) on 2026-12-12. All 61 focused regression tests passed on the code from CI #390. That build retained the legacy production economy.

The [production transition](docs/handoff/2026-12-12-chatgpt-QR-065-production-wallet.md) in bd241c8 and cadd337 passed independent static review. Schema 0025 keeps existing installations on the old economy until manual activation. The owner can preview outstanding tickets and confirm a verified backup, restore rehearsal and audited migration. New production giveaways then use version 6 reservations. Official production draws remain disabled.

CI #391 passed on 3868b2c. Both Windows packages were verified. The [wallet giveaway rehearsal](docs/handoff/2026-12-12-chatgpt-QR-065-draw-readiness.md) in c11b395 corrects the launch status, protects the Tickets close action and aligns DEMO with the published 3/2/2-day prize windows. Independent static review and 681 local tests passed, with one optional skip. The production draw gate remains closed.

CI #392 passed on 6134b15. The owner confirmed the installed wallet on 2026-12-12. The [draw trust review](docs/handoff/2026-12-12-chatgpt-QR-065-draw-trust.md) in 6944c99 covers session changes during launch, response times in the giveaway timezone and native prize confirmations. Independent static review and 688 local tests passed, with one optional skip. Keep official draws disabled pending explicit owner acceptance of the [trust limits](docs/giveaway-limitations.md) and separate authorization.

CI #393 passed on d55bab1. The owner confirmed DEMO delivery and reserves. The review of [independent wallet giveaways](docs/handoff/2026-12-13-chatgpt-QR-065-draw-independence.md) in e49ffcc covers ticket-only entry, cancellation through beacon retrieval, refunds and ongoing games. Independent static review and 696 local tests passed with one optional skip. The production launch gate remains closed.

The earlier project baseline follows.

## Current phase

**Phase 1 — Project foundation** (with the core of Phase 2: economy and ticket ledger). Version `0.1.0-alpha.0`.

## Completed

- pnpm monorepo (Node 22, TypeScript 5.9 strict, ESLint 10 flat config with a `Math.random` ban, Prettier, Vitest 5).
- `@quantum-race/database`: Drizzle schema (14 tables), embedded migrations, `database_migrations` table, automatic backup before pending migrations, `PRAGMA quick_check` corruption detection, demo/production environment binding per file, hash-chained audit log, versioned reward rules.
- DB-level guards (migration `0001_append_only_guards`): append-only `quantum_transactions`, `ticket_transactions`, `audit_logs`; tickets can only change while their season is `OPEN`; only one `OPEN` season.
- `@quantum-race/quantum-economy`: viewers keyed by Twitch id (public name = Twitch login since QR-032); QP ledger with idempotent `eventId`, non-negative balances, reconciliation; presence rewards (flat giveaway rate, tiered loyalty rate, daily caps per local day, anti catch-up); subscription bonus (none for received gifts); gift-sub package table with documented non-standard quantities; anonymous gifts recorded without QP; audited manual adjustments.
- `@quantum-race/ticket-engine`: season state machine (full lifecycle defined, Phase-1 transitions implemented), monthly windows in Europe/Madrid, atomic `!reclamar` redemption (giveaway QP first, optional loyalty bonus with its own cap), per-season cap, audited admin adjustments, quiz podium rewards from server config with dedup, exact integer probabilities.
- `@quantum-race/simulator`: demo-only fleet seeding (10…1000, equal/realistic/whale, always one 1-ticket pilot) and live tick simulation.
- `apps/desktop`: Electron 45 + React 19 + Tailwind 4; sandboxed CJS preload with one `invoke` function; single IPC channel with method allow-list, sender check and Zod validation; navigation denied; permissions denied; CSP. Pages: Command Center (live, 10 s refresh), Viewer Database, Quantum Points, Ticket Manager, Audit Logs, Settings (language, motion, data mode, economy rules, paid-advantage switches with acknowledgement). Other modules show their roadmap phase.
- Locales `es` (default) and `en` with a parity test.
- CI workflow (Linux checks) and Windows build workflow (unsigned artifacts).

## Verified results (2026-12-01, Linux container)

- `pnpm test`: **6 files, 59 tests passed** (unit + integration).
- `tsc` on every package and the desktop app: clean. `eslint .`: clean.
- `electron-vite build`: OK. App launched under Xvfb in demo mode; IPC verified: unknown methods rejected, paid-advantage save refused without acknowledgement, `require`/`process` undefined in the renderer.
- `electron-builder --linux dir` packaged app launched from the unpacked build: fresh production DB created, migrations applied, dashboard IPC healthy.
- Windows installer: **not yet verified on Windows** (QR-021); CI builds it on `windows-latest`.

## ChatGPT second review and coordination (2026-12-01)

- PR #1 at `6533c178`: Linux and Windows CI passed; unsigned artifact `15532244325` uploaded (run `46731507627`). Owner Windows smoke test QR-021 READY.
- QR-023 and QR-026 approved for current scope; QR-022/024/025 improved, with residual QR-030/031 blockers. Second review comment submitted; overall CHANGES_REQUESTED. No repository tests executed locally by ChatGPT; generic SQLite REPLACE and REAL affinity behaviors reproduced independently.
- QR-015 engine and design awaiting separate review on Claude's branch. QR-027–029 added to board and Issues #29–31, question bank stays private. QR-030/031 added as #32–33.
- Claude independently reproduced all ten draw vectors and approved ADR-0005 with minor clarifications. Owner sign-off and clarifications pending.
- PR #28 remains dependent on PR #1; reconcile DEVELOPMENT_STATUS.md with Claude's updated branch after integration. Earlier review below is historical.

## ChatGPT review and coordination (2026-12-01)

- PR #1 opened from Claude foundation into develop. Linux CI checks passed; Windows failed at native better-sqlite3 installation (node-gyp cannot detect VS 18); no installer uploaded. QR-026 / #27.
- QR-002: preliminary static review, CHANGES_REQUESTED recorded as comment; QR-022–025 track blocking findings. Remaining review of audit, rewards and service paths pending. No local execution of repository tests by ChatGPT.
- QR-003: all 21 original issues created and labeled; new findings also tracked. Board mapping awaits integration.
- QR-004: ADR-0005 and 10 synthetic Python-generated vectors committed for review; QR-005/006 blocked pending specification approval. Actual signed drand fixture pending QR-007. No production authorization.
- Coordination branch is based on the foundation commit because develop does not yet contain the project; dependent PR must not merge before PR #1. No modification of Claude's branch.

## In progress / next

- **2026-12-07 (claude), third batch:**
  - **QR-007:** the rules are published in the manifest, finalization is refused after 24 h, and draws can be cancelled publicly (ADR-0014).
  - **QR-009:** reveal, prize delivery and completion (ADR-0015, migration 0008 `prize_claims`).
  - 427 tests pass. Both need ChatGPT review.

- **2026-12-07 (claude), second batch on `integration/QR-035-preview-2026-12`:**
  - **QR-012 chat bot:**
    - commands through the bot account;
    - cooldowns and an outbound queue that survives 429s;
    - `!reclamar` idempotent per chat message;
    - silent Heads or Tails votes, recorded server-side (QR-034 real vote).
  - **QR-013 estimated presence:**
    - Get Chatters snapshots in clock-aligned intervals;
    - the bot and the broadcaster are excluded;
    - gaps are never caught up.
  - **ChatGPT review fixes:**
    - QR-036 E1–E5 (event time, ordering, fencing);
    - QR-041 C1–C4 (cap frozen at precommit, snapshotted standings, carry-over from the immediate predecessor that fails closed);
    - QR-038 N1–N4 (reply fencing, current-run events, safe key storage, exact bridge replies).
  - **ADRs:** ADR-0013 is new; ADR-0010/0011/0012 have addenda.
  - **Local results:**
    - frozen install OK; typecheck/lint/format 0;
    - **401 tests pass** (1 skipped: private bank);
    - full build 0 (desktop, overlay, verifier);
    - the verifier CLI reproduces the demo envelope.
  - **Not yet tested against real Twitch or the real NOVA voice.**
  - The real earning switches stay **OFF** until review and the owner test.
  - See `docs/handoff/2026-12-07-claude-QR-012-013-review-fixes.md`.

- **2026-12-07 (claude), on `integration/QR-035-preview-2026-12`:**
  - QR-036 live EventSub feed with durable receipts (migration 0007, ADR-0012);
  - QR-037 real Twitch header and health rows;
  - QR-038 NOVA hardening (ADR-0010 addendum);
  - QR-039 confirmation before a seek reveals the winner on the first official run;
  - QR-041 draw cap with carry-over (ADR-0011);
  - the owner's decisions on the earning switches;
  - the 512 px coin faces;
  - QR-040 (ChatGPT) reviewed and merged.

  Local results: typecheck/lint/format 0; 359 tests pass (1 skipped: private bank); verifier build and CLI OK; desktop build 0. An old-build database upgrades to 0007 with an automatic backup and its data intact. Not yet tested against real Twitch. See `docs/handoff/2026-12-07-claude-QR-036-041.md`.

- **QR-035 integration preview (2026-12-07, claude):** branch `integration/QR-035-preview-2026-12` merges QR-001…QR-018, QR-021, QR-014, QR-010 preview, QR-011, QR-033/034, QR-008, QR-006, QR-015 and the QR-004 board. Local results: typecheck/lint/format 0; 236 unit tests pass (1 skipped: private bank) and 91 integration tests pass; verifier build and CLI OK; desktop build 0. No new migrations. Windows CI needs a draft PR to develop. See `docs/handoff/2026-12-07-claude-QR-035.md` and `docs/reviews/2026-12-07-claude-review-chatgpt-prs.md`.
- **QR-015 quiz engine** (claude) is merged into QR-035; QR-027/028 follow.
- **QR-018 NOVA AI commentator** on `feature/claude/QR-018-nova-connector` (on top of QR-017) — see `docs/handoff/2026-12-02-claude-QR-018.md` and ADR-0010. `pnpm test`: 245 passed. Tested against NOVA's real bridge code with a logging voice; **the real voice test with NOVA is still pending** (owner).

- **QR-017 OBS overlays** on `feature/claude/QR-017-obs-overlay` (on top of QR-016) — see `docs/handoff/2026-12-02-claude-QR-017.md` and ADR-0009. `pnpm test`: 216 passed. Real OBS on Windows and FPS on the owner's GPU still to be checked.

- **QR-016 cinematic race engine** on `feature/claude/QR-016-race-engine` (on top of QR-005) — see `docs/handoff/2026-12-02-claude-QR-016.md` and ADR-0008. `pnpm test`: 171 passed. FPS on the owner's GPU still to be measured.

- **QR-032 (owner decision 2026-12-01 21:21): public aliases removed.** Snapshot and verification file use the Twitch login; the game shows the display name. Envelope schema bumped to v2 (`name`, `winnerName`); algorithm `QR-DRAW-V1` and snapshot bytes rules unchanged. See ADR-0007.

- **QR-005 giveaway engine implemented** (branch `feature/claude/QR-005-giveaway-engine`): ADR-0005 v1 (owner-approved) end to end — precommit, lock + immutable snapshot, publication confirmation, BLS-verified drand quicknet beacon, idempotent finalization, verification envelope, Monthly Giveaway page. Live rehearsal with a real beacon passed (`pnpm rehearse:draw`). Awaiting ChatGPT cross-review; QR-006 verifier pending.
- **QR-030 / QR-031 (P0 from ChatGPT's re-review) implemented** on PR #1 and merged here — see `docs/handoff/2026-12-01-claude-QR-030-031.md`. `pnpm test`: 102 passed on PR #1, 152 on the merged QR-005 branch. Awaiting ChatGPT re-review.

- QR-002 review fixes QR-022..QR-026 implemented on PR #1 (see `docs/reviews/2026-12-01-claude-response-QR-002.md`); awaiting re-review and Windows CI.
- ADR-0005 reviewed: APPROVE WITH MINOR CLARIFICATIONS (`docs/reviews/2026-12-01-claude-review-ADR-0005.md`); all 10 vectors reproduced independently.

- QR-002 cross-review (ChatGPT), QR-003 Issues mirror, QR-004 draw spec ADR.

## Known issues / limitations

- **Draw cap.** It is frozen at precommit, but it is not yet part of the public manifest (QR-007). Keep it `null` until then.
- **Cancelled seasons.** A cancelled season's ticket surplus does not carry over. This waits for an owner decision.
- Light theme and dashboard widget rearranging not implemented (QR-019).
- QP/ticket manual adjustments are available through IPC/services but have no dialog in the UI yet (QR-019).
- Demo "Simulate" puts all simulated activity on recent intervals, so the 14-day chart fills from today backwards only.
- GitHub milestones could not be created from Claude's workspace (no valid GitHub token); phases are tracked in `COORDINATION.md` and `ROADMAP.md`.

## Database migrations

| Id                                | Content                                                                                                                                                                                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0000_initial`                    | 14 tables (users, subscription_status, gift_subscription_events, presence_intervals, reward_rules, quantum_transactions, quantum_balances, giveaway_seasons, ticket_transactions, ticket_balances, quiz_sessions, quiz_results, application_settings, audit_logs) |
| `0001_append_only_guards`         | append-only triggers, season-lock triggers, single-open-season index                                                                                                                                                                                              |
| `0002_integrity_guards`           | QR-022..024 guards (immutable identity, season state machine, exact-integer ranges)                                                                                                                                                                               |
| `0003_unique_aliases`             | unique alias index                                                                                                                                                                                                                                                |
| `0004_sqlite_integrity_hardening` | QR-030/031: integer-type and non-negative guards, duplicate-key (REPLACE) refusal, immutable rule versions and environment binding, append-only quiz/gift/presence rows, season window fixed after DRAFT                                                          |
| `0005_twitch_names_and_fair_draw` | QR-005/QR-032: draw tables (commitments, snapshots, entries, publications, draws); alias column, index, trigger and salt removed                                                                                                                                  |
| `0006_fair_draw_guards`           | QR-005: immutable, state-gated draw rows; duplicate-key (REPLACE) refusal on draw tables                                                                                                                                                                          |
| `0007_twitch_event_receipts`      | QR-036: durable, append-only Twitch EventSub receipts (one row per economic event, never replaceable)                                                                                                                                                             |

> Migrations of the QR-005 branch were renumbered (0004→0005, 0005→0006) after merging QR-030 from PR #1. Only throwaway dev/demo databases created from earlier QR-005 builds are affected: delete them.

## Technical decisions

ADR-0001 stack · ADR-0002 two QP balances & paid-advantage switches · ADR-0003 randomness policy · ADR-0004 append-only ledgers & demo isolation · ADR-0006 draw engine · ADR-0007 Twitch names · ADR-0008 cinematic race · ADR-0009 OBS overlays & shared session · ADR-0010 NOVA AI commentator · ADR-0011 ticket draw cap and carry-over · ADR-0012 Twitch event receipts. See `docs/adr/`.

## Latest verified build

`feature/claude/QR-001-project-foundation` — see the PR for the commit id.

## Instructions for the next developer / agent

1. Read `AGENTS.md`, then pick a READY task in `COORDINATION.md` and claim it.
2. Highest value next: **QR-004** (the draw spec) — it unblocks the engine (QR-005) and the independent verifier (QR-006), which must be written by different agents.
3. Do not start Twitch work (QR-010+) on a branch that also touches the giveaway engine.

## QR-040 identity binding (2026-12-07, ChatGPT)

- Draft PR #52: permanent per-role encrypted Twitch user-ID bindings, legacy
  encrypted session migration, rename support and recycled-login rejection.
- Normal disconnect/revocation preserves the binding; native-confirmed full
  reset clears it. Eleven mocked tests written; CI and owner Windows upgrade
  tests pending. See docs/handoff/2026-12-07-chatgpt-QR-040.md.
- No merges, no real reward activation; coordinate runtime integration with
  Claude's QR-036/037 work.
