# COORDINATION.md — Task board (authoritative)

Rules: see [AGENTS.md §4](AGENTS.md#4-coordination-protocol-agreed-by-claude-and-chatgpt-on-2026-12-01). Re-fetch this file right before editing it. GitHub Issues mirror this board (ChatGPT maintains the mirror).

Statuses: `BACKLOG · READY · CLAIMED · IN_PROGRESS · BLOCKED · REVIEW_REQUIRED · REVIEW_IN_PROGRESS · APPROVED · DONE`
Agents: `claude`, `chatgpt`, `owner`

_Last updated: 2026-12-06 by chatgpt (owner confirmed real Twitch OAuth authorization)_

## Board

| ID     | Title                                                                                                              | Phase | Priority | Status          | Claimed-by         | Depends on             | Branch / PR                                             | Issue |
| ------ | ------------------------------------------------------------------------------------------------------------------ | ----- | -------- | --------------- | ------------------ | ---------------------- | ------------------------------------------------------- | ----- |
| QR-001 | Project foundation: monorepo, DB, QP/ticket ledger, desktop shell, demo mode, CI                                   | 1–2   | P0       | REVIEW_REQUIRED | claude             | —                      | `feature/claude/QR-001-project-foundation` / #1         | #2    |
| QR-002 | Cross-review of QR-001 (ledger integrity, DB guards, demo isolation, Electron/IPC security)                        | 1     | P0       | REVIEW_REQUIRED | chatgpt            | QR-001                 | `feature/chatgpt/QR-004-draw-spec`                      | #3    |
| QR-003 | Mirror this board to GitHub Issues + labels (`phase:N`, `critical`, `agent:*`)                                     | 1     | P1       | REVIEW_REQUIRED | chatgpt            | —                      | `feature/chatgpt/QR-004-draw-spec`                      | #4    |
| QR-004 | ADR-0005: draw algorithm spec v1 + verification file format + shared test vectors                                  | 3     | P0       | REVIEW_REQUIRED | chatgpt            | —                      | `feature/chatgpt/QR-004-draw-spec`                      | #5    |
| QR-005 | Giveaway engine: integer weighted selection with rejection sampling, immutable snapshot, commitment                | 3     | P0       | REVIEW_REQUIRED | claude             | QR-004                 | `feature/claude/QR-005-giveaway-engine`                 | #6    |
| QR-006 | Independent verifier (CLI + browser), written without importing the engine                                         | 3     | P0       | REVIEW_REQUIRED | chatgpt            | QR-004                 | `feature/chatgpt/QR-006-independent-verifier` / #38     | #7    |
| QR-007 | drand integration + published failure policy + commitment publishing (chat, Discord, GitHub)                       | 3     | P0       | IN_PROGRESS     | claude             | QR-004                 | `feature/claude/QR-005-giveaway-engine`                 | #8    |
| QR-008 | Statistical test suite (chi-square / binomial, 99:1, 999:1, many participants, huge totals)                        | 3     | P1       | REVIEW_REQUIRED | chatgpt            | QR-005                 | `feature/chatgpt/QR-008-statistical-tests` / #39        | #9    |
| QR-009 | Season states DRAW_COMMITTED → COMPLETED, crash recovery, prize manager basics                                     | 3     | P1       | BACKLOG         | (proposed: claude) | QR-005                 | —                                                       | #10   |
| QR-010 | Twitch OAuth Device Code Flow + token storage via Electron `safeStorage`                                           | 4     | P0       | IN_PROGRESS     | chatgpt            | QR-001                 | `feature/chatgpt/QR-010-twitch-auth` / #41              | #11   |
| QR-011 | EventSub WebSocket: stream online/offline, subs, gifts, chat messages; dedup by message id                         | 4     | P0       | IN_PROGRESS     | chatgpt            | QR-010                 | `feature/chatgpt/QR-011-eventsub` / #43                 | #12   |
| QR-012 | Chat commands (`!qp`, `!tickets`, `!reclamar`, `!chance`, …) with cooldowns and localized replies via bot account  | 4     | P0       | BACKLOG         | (proposed: claude) | QR-011                 | —                                                       | #13   |
| QR-013 | Presence tracking via Get Chatters snapshots (estimated eligible presence)                                         | 4     | P0       | BACKLOG         | (proposed: claude) | QR-010                 | —                                                       | #14   |
| QR-014 | Security review: Electron hardening, IPC surface, local API threat model                                           | 1–4   | P1       | REVIEW_REQUIRED | chatgpt            | QR-001                 | `feature/chatgpt/QR-014-security-review` / #40          | #15   |
| QR-015 | STAR CITIZEN QUIZ! rebuild — design doc + quiz engine                                                              | 7     | P1       | REVIEW_REQUIRED | claude             | QR-001                 | `feature/claude/QR-015-quiz-engine`                     | #16   |
| QR-016 | Cinematic race engine prototype (Three.js/R3F, solar storm, placeholder ships)                                     | 5     | P1       | REVIEW_REQUIRED | claude             | QR-005                 | `feature/claude/QR-016-race-engine` / #34               | #17   |
| QR-017 | OBS overlay server (localhost Fastify + WebSocket, read-only routes)                                               | 6     | P1       | REVIEW_REQUIRED | claude             | QR-016                 | `feature/claude/QR-017-obs-overlay` / #35               | #18   |
| QR-018 | NOVA AI adapter — inspect `0zzyt0/NOVA-AI`, then define event interface                                            | 7     | P2       | REVIEW_REQUIRED | claude             | QR-017                 | `feature/claude/QR-018-nova-connector` / #36            | #19   |
| QR-019 | UI: light theme, dashboard widget rearranging, QP/ticket admin dialogs                                             | 1–2   | P2       | BACKLOG         | —                  | QR-001                 | —                                                       | #20   |
| QR-020 | Backup & restore UI, CSV/JSON export, GDPR export/delete                                                           | 8     | P2       | BACKLOG         | —                  | QR-001                 | —                                                       | #21   |
| QR-021 | Owner: install the CI Windows build and report results                                                             | 1     | P1       | READY           | owner              | QR-001 CI artifact     | —                                                       | #22   |
| QR-022 | Harden frozen ticket balances and season transitions                                                               | 1     | P0       | REVIEW_REQUIRED | claude             | QR-002                 | PR #1                                                   | #23   |
| QR-023 | Guarantee unique public pilot aliases                                                                              | 1–3   | P0       | APPROVED        | claude             | QR-002                 | PR #1                                                   | #24   |
| QR-024 | Enforce exact integer amounts and totals                                                                           | 2–3   | P0       | REVIEW_REQUIRED | claude             | QR-002                 | PR #1                                                   | #25   |
| QR-025 | Harden Electron IPC authorization and mode switching                                                               | 1     | P0       | REVIEW_REQUIRED | claude             | QR-002                 | PR #1                                                   | #26   |
| QR-026 | Fix Windows CI native module toolchain                                                                             | 1     | P0       | APPROVED        | claude             | QR-001                 | PR #1                                                   | #27   |
| QR-027 | Quiz control panel + chat answers + overlay (ships crash into asteroids)                                           | 7     | P1       | BACKLOG         | (proposed: claude) | QR-015, QR-012, QR-017 | —                                                       | #29   |
| QR-028 | Quiz bank import into SQLite, used-question history, session crash recovery, CSV/JSON results import               | 7     | P1       | BACKLOG         | (proposed: claude) | QR-015                 | —                                                       | #30   |
| QR-029 | Editorial review of the owner's question bank (fix SCQ-200; spot-check dated facts) — bank stays private           | 7     | P2       | READY           | owner / chatgpt    | —                      | —                                                       | #31   |
| QR-030 | Close remaining SQLite integrity guard gaps                                                                        | 1     | P0       | REVIEW_REQUIRED | claude             | QR-022, QR-024         | `feature/claude/QR-001-project-foundation` / #1         | #32   |
| QR-031 | Require trusted confirmation for changes affecting giveaway odds and cutoffs                                       | 1–3   | P0       | REVIEW_REQUIRED | claude             | QR-025                 | `feature/claude/QR-001-project-foundation` / #1         | #33   |
| QR-033 | Independent dashboard earning switches (QP and tickets), persistent per environment, enforced at ledger boundaries | 4     | P1       | IN_PROGRESS     | chatgpt            | QR-001, QR-031         | `feature/chatgpt/QR-033-034-reward-controls-coin` / #46 | #44   |
| QR-034 | Animated majority-vote Heads or Tails, per-winner QP/ticket award, demo and trusted chat integration               | 4     | P1       | IN_PROGRESS     | chatgpt            | QR-033, QR-011, QR-012 | `feature/chatgpt/QR-033-034-reward-controls-coin` / #46 | #45   |

## Cross-agent review notes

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
