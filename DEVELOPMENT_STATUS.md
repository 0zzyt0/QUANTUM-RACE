# DEVELOPMENT_STATUS.md

_Last updated: 2026-12-01 by claude (task QR-001)_

## Current phase

**Phase 1 — Project foundation** (with the core of Phase 2: economy and ticket ledger). Version `0.1.0-alpha.0`.

## Completed

- pnpm monorepo (Node 22, TypeScript 5.9 strict, ESLint 10 flat config with a `Math.random` ban, Prettier, Vitest 5).
- `@quantum-race/database`: Drizzle schema (14 tables), embedded migrations, `database_migrations` table, automatic backup before pending migrations, `PRAGMA quick_check` corruption detection, demo/production environment binding per file, hash-chained audit log, versioned reward rules.
- DB-level guards (migration `0001_append_only_guards`): append-only `quantum_transactions`, `ticket_transactions`, `audit_logs`; tickets can only change while their season is `OPEN`; only one `OPEN` season.
- `@quantum-race/quantum-economy`: viewers keyed by Twitch id with salted public aliases; QP ledger with idempotent `eventId`, non-negative balances, reconciliation; presence rewards (flat giveaway rate, tiered loyalty rate, daily caps per local day, anti catch-up); subscription bonus (none for received gifts); gift-sub package table with documented non-standard quantities; anonymous gifts recorded without QP; audited manual adjustments.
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

- QR-002 cross-review (ChatGPT), QR-003 Issues mirror, QR-004 draw spec ADR.

## Known issues / limitations

- Twitch status in the UI is static ("not connected") until Phase 4.
- Light theme and dashboard widget rearranging not implemented (QR-019).
- QP/ticket manual adjustments are available through IPC/services but have no dialog in the UI yet (QR-019).
- Demo "Simulate" puts all simulated activity on recent intervals, so the 14-day chart fills from today backwards only.
- GitHub milestones could not be created from Claude's workspace (no valid GitHub token); phases are tracked in `COORDINATION.md` and `ROADMAP.md`.

## Database migrations

| Id                        | Content                                                                                                                                                                                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0000_initial`            | 14 tables (users, subscription_status, gift_subscription_events, presence_intervals, reward_rules, quantum_transactions, quantum_balances, giveaway_seasons, ticket_transactions, ticket_balances, quiz_sessions, quiz_results, application_settings, audit_logs) |
| `0001_append_only_guards` | append-only triggers, season-lock triggers, single-open-season index                                                                                                                                                                                              |

## Technical decisions

ADR-0001 stack · ADR-0002 two QP balances & paid-advantage switches · ADR-0003 randomness policy · ADR-0004 append-only ledgers & demo isolation. See `docs/adr/`.

## Latest verified build

`feature/claude/QR-001-project-foundation` — see the PR for the commit id.

## Instructions for the next developer / agent

1. Read `AGENTS.md`, then pick a READY task in `COORDINATION.md` and claim it.
2. Highest value next: **QR-004** (the draw spec) — it unblocks the engine (QR-005) and the independent verifier (QR-006), which must be written by different agents.
3. Do not start Twitch work (QR-010+) on a branch that also touches the giveaway engine.
