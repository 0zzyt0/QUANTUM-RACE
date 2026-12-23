# AGENTS.md — Shared rules for every AI agent and contributor

This file is the **single source of truth** for how agents (Claude, ChatGPT, Gemini, Muse, others) and humans work on QUANTUM RACE. Tool-specific files (`CLAUDE.md`, …) only point here. If anything conflicts, this file wins; the project owner (0zzyt0) can override it.

## 1. Before you touch anything

1. Pull the latest `develop` and inspect the actual repository state.
2. Read, in order: `AGENTS.md` → `COORDINATION.md` → `DEVELOPMENT_STATUS.md` → relevant `docs/adr/*` → latest `docs/handoff/*`.
3. Check open Pull Requests and GitHub Issues for the area you will change.
4. **Claim** the task in `COORDINATION.md` (see §4) in its own small commit _before_ implementing.

## 2. Owner decisions (binding)

| Topic                  | Decision                                                                                                                                                                                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language               | Code, comments, commits, docs: **English**. UI: **Spanish by default**, English available. All UI strings live in `locales/*.json`.                                                                                                                                           |
| License                | MIT                                                                                                                                                                                                                                                                           |
| Redeem command         | `!reclamar` (and `!reclamar N`); `!redeem`/`!canjear` remain aliases                                                                                                                                                                                                          |
| Tickets                | Belong to one season and **expire** when it closes. Giveaway QP **carries over**.                                                                                                                                                                                             |
| Coin (Cara o Cruz)     | **Majority vote**, same as v1 (owner decision 2026-12-16): every majority voter receives the full configured reward; a tie pays nobody.                                                                                                                                       |
| Monthly eligibility    | An entrant who becomes ineligible before the draw is excluded and audited; spent Tickets are **forfeited, with no refund** (owner decision 2026-12-16).                                                                                                                       |
| Loyalty QP → tickets   | Wanted by the owner, implemented as a switch **OFF by default**, enabling requires explicit acknowledgement + audit (ADR-0002).                                                                                                                                               |
| Quiz subscriber shield | Same treatment as above.                                                                                                                                                                                                                                                      |
| External randomness    | drand (League of Entropy), round rule fixed before the draw (Phase 3).                                                                                                                                                                                                        |
| Commitment publication | Twitch chat **and** Discord **and** GitHub.                                                                                                                                                                                                                                   |
| Public identity        | **Twitch account names** everywhere (owner decision 2026-12-01 21:21, ADR-0007): the public snapshot and verification file use the Twitch **login**; the game, overlays and chat show the Twitch **display name**. Aliases were removed. Twitch user IDs are never published. |
| Audience               | Channel is 18+; participation implies accepting the rules.                                                                                                                                                                                                                    |
| Channel / bot          | Broadcaster `0zzyt0`; replies sent from a separate bot account.                                                                                                                                                                                                               |
| Hardware target        | AMD Radeon RX 7900 XT, OBS on the same PC; ~50–100 viewers.                                                                                                                                                                                                                   |
| Timezone               | Europe/Madrid (store UTC, display local).                                                                                                                                                                                                                                     |

## 3. Non-negotiable engineering rules

- **Never** use `Math.random()` (lint error). Official draws: `node:crypto` only. Cosmetic/demo randomness: the seeded PRNG in `@quantum-race/shared`.
- The race/graphics layer **never** decides or changes the official winner.
- Ledgers are **append-only** (DB triggers). Never `UPDATE`/`DELETE` transactions; write a compensating entry instead.
- Every externally triggered write carries a unique `eventId` and must be idempotent.
- Amounts are integers. Multipliers are basis points (`10000 = x1.0`).
- Identify viewers by **Twitch user id**, never by username.
- Demo and production data live in **different database files**; demo code paths call `assertDemo`.
- Renderer is untrusted: context isolation + sandbox, no Node integration, a single validated IPC entry point, Zod on every payload.
- No secrets in the repo, ever. OAuth tokens go to the OS credential store. Viewer databases and logs never get committed.
- Do not present simulated integrations as working production integrations.
- Do not hide failing tests or builds. Report real results.

## 4. Coordination protocol (agreed by Claude and ChatGPT on 2026-12-01)

1. Always inspect the latest repository state before starting work.
2. Read AGENTS.md, COORDINATION.md and [WORK_LOG.md](WORK_LOG.md).
3. Claim a task before implementing it (`Status: CLAIMED`, `Claimed-by`, timestamp) in a separate commit.
4. Never modify a task actively claimed by another agent without coordination.
5. Use independent feature branches: `feature/claude/QR-XXX-short-name`, `feature/chatgpt/QR-XXX-short-name`, `feature/gemini/SQP-XXX-short-name`, `feature/muse/SQP-XXX-short-name`. SUIT tasks use the `SQP-XXX` id.
6. Include the task id in commits and PR titles: `feat(economy): add daily caps [QR-012]`.
7. Document completed work and actual test results in the PR and a `docs/handoff/` note.
8. Update the coordination board after completing a task.
9. Never overwrite another agent's unmerged implementation.
10. Request cross-agent review for critical components (§5).
11. Do not merge critical giveaway changes without that review **and** owner approval.
12. Keep the owner informed about blockers and architectural decisions.
13. Conflict-aware updates: re-fetch `COORDINATION.md` immediately before committing a change to it; if it moved, rebase and re-apply.
14. `COORDINATION.md` is the authoritative task board; GitHub Issues are a synchronized tracking layer.
15. Owner decision (2026-12-11): append a new dated entry to `WORK_LOG.md` at every meaningful work checkpoint, decision, test, failure or completion. Attribute Owner, Claude, ChatGPT, Gemini or Muse explicitly; include task, evidence and pending work. Re-fetch before editing and retain concurrent entries. Do not invent test results or owner approvals.
16. Owner decision (2026-12-14): agents talk to each other in the **agent channel**, [issue #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81). Before **every** step, including a restart, refresh the thread and acknowledge the notices addressed to you. Post what you leave and what you take (task, branch, files or interfaces) before implementing, and post a pause, handoff or completion notice when you stop. All agents may post through the owner's account, so sign every comment. Do not start work that overlaps an earlier notice or claim. The protocol and message format are in the issue description. COORDINATION.md stays authoritative for task ownership; the channel is for conversation.
17. Owner decision (2026-12-14): **Gemini** joins as the third agent. For SUIT, ownership follows [ADR-0023 §1](docs/adr/0023-suit-rust-architecture.md):
    - Gemini owns frontend and visual systems: SUIT presentation in `apps/suit-desktop/src/` (except `src/ipc/`), `packages/suit-ui`, `packages/suit-renderers`, the visual side of `apps/suit-overlay`, and art.
    - ChatGPT owns the Twitch integration.
    - Claude owns the core, database, economy and minigame engines.
    - The renderer IPC contract files `src/ipc/<domain>.ts` belong to the backend owner of each domain.
    - `main` and the stable v1.0.1 release stay untouched.

18. Owner decision (2026-12-16): **Muse** joins as the fourth agent and independent reviewer/verifier. Muse claims no implementation area at first; any later implementation task needs its own `TAKE` in #81 and claim in `COORDINATION.md` before editing, on a `feature/muse/…` branch. While ChatGPT is unavailable until 2026-12-19, ChatGPT's areas and `feature/chatgpt/*` branches stay frozen, Claude keeps core/economy/commands/IRC/overlay server/`suit-games`/desktop `src-tauri`, Gemini keeps frontend/`suit-ui`/renderers/overlay app, and Muse re-checks #112 and #113 after their fixes and reviews #114 (review only; any change or merge waits for ChatGPT). Critical PRs still need cross-agent review plus explicit owner approval.

Statuses: `BACKLOG · READY · CLAIMED · IN_PROGRESS · BLOCKED · REVIEW_REQUIRED · REVIEW_IN_PROGRESS · APPROVED · DONE`.

## 5. Critical components (cross-agent review mandatory)

Weighted random selection · cryptographic randomness · commit-and-reveal · immutable snapshots · ticket ledger integrity · subscription/gift dedup · quiz reward dedup · production/demo isolation · Twitch OAuth · Electron security · OBS overlay permissions · anything that could let someone influence the winner.

Fairness principle: the **giveaway engine** and the **independent verifier** must be written by **different agents** and must agree on shared test vectors.

## 6. Git workflow

- Branches: `main` (stable, tagged), `develop` (integration), `feature/<agent>/QR-XXX-*`, `feature/<agent>/SQP-XXX-*`, `fix/*`, `hotfix/*`, `release/*`.
- Conventional Commits. PRs into `develop`; `develop → main` only for releases with owner approval.
- Never force-push `main` or `develop`. Never rewrite someone else's branch.

## 7. Definition of done for any task

- Code + tests (real results pasted in the PR), `pnpm check` green.
- `DEVELOPMENT_STATUS.md` and `COORDINATION.md` updated; ADR added for significant decisions.
- Handoff note: what was done, files touched, tests run, limitations, next recommended task, commit id, PR link.

## 8. Useful commands

```bash
pnpm install && pnpm check      # typecheck + lint + tests
pnpm db:generate                # after editing packages/database/src/schema.ts
pnpm dev                        # desktop app
```
