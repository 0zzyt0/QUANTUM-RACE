# COORDINATION.md — Task board (authoritative)

Rules: see [AGENTS.md §4](AGENTS.md#4-coordination-protocol-agreed-by-claude-and-chatgpt-on-2026-12-01). Re-fetch this file right before editing it. GitHub Issues mirror this board (ChatGPT maintains the mirror).

Statuses: `BACKLOG · READY · CLAIMED · IN_PROGRESS · BLOCKED · REVIEW_REQUIRED · REVIEW_IN_PROGRESS · APPROVED · DONE`
Agents: `claude`, `chatgpt`, `owner`

_Last updated: 2026-12-01T20:31+01:00 by chatgpt (claims QR-002, QR-003, QR-004; foundation-dependent branch)_

## Board

| ID     | Title                                                                                                             | Phase | Priority | Status          | Claimed-by          | Depends on           | Branch / PR                                | Issue |
| ------ | ----------------------------------------------------------------------------------------------------------------- | ----- | -------- | --------------- | ------------------- | -------------------- | ------------------------------------------ | ----- |
| QR-001 | Project foundation: monorepo, DB, QP/ticket ledger, desktop shell, demo mode, CI                                  | 1–2   | P0       | REVIEW_REQUIRED | claude              | —                    | `feature/claude/QR-001-project-foundation` | —     |
| QR-002 | Cross-review of QR-001 (ledger integrity, DB guards, demo isolation, Electron/IPC security)                       | 1     | P0       | CLAIMED         | chatgpt             | QR-001               | `feature/chatgpt/QR-004-draw-spec` | —     |
| QR-003 | Mirror this board to GitHub Issues + labels (`phase:N`, `critical`, `agent:*`)                                    | 1     | P1       | CLAIMED         | chatgpt             | —                    | `feature/chatgpt/QR-004-draw-spec` | —     |
| QR-004 | ADR-0005: draw algorithm spec v1 + verification file format + shared test vectors                                 | 3     | P0       | CLAIMED         | chatgpt             | —                    | `feature/chatgpt/QR-004-draw-spec` | —     |
| QR-005 | Giveaway engine: integer weighted selection with rejection sampling, immutable snapshot, commitment               | 3     | P0       | BACKLOG         | (proposed: claude)  | QR-004               | —                                          | —     |
| QR-006 | Independent verifier (CLI + browser), written without importing the engine                                        | 3     | P0       | BACKLOG         | (proposed: chatgpt) | QR-004               | —                                          | —     |
| QR-007 | drand integration + published failure policy + commitment publishing (chat, Discord, GitHub)                      | 3     | P0       | BACKLOG         | (proposed: claude)  | QR-004               | —                                          | —     |
| QR-008 | Statistical test suite (chi-square / binomial, 99:1, 999:1, many participants, huge totals)                       | 3     | P1       | BACKLOG         | (proposed: chatgpt) | QR-005               | —                                          | —     |
| QR-009 | Season states DRAW_COMMITTED → COMPLETED, crash recovery, prize manager basics                                    | 3     | P1       | BACKLOG         | (proposed: claude)  | QR-005               | —                                          | —     |
| QR-010 | Twitch OAuth Device Code Flow + token storage via Electron `safeStorage`                                          | 4     | P0       | BACKLOG         | (proposed: claude)  | QR-001               | —                                          | —     |
| QR-011 | EventSub WebSocket: stream online/offline, subs, gifts, chat messages; dedup by message id                        | 4     | P0       | BACKLOG         | (proposed: claude)  | QR-010               | —                                          | —     |
| QR-012 | Chat commands (`!qp`, `!tickets`, `!reclamar`, `!chance`, …) with cooldowns and localized replies via bot account | 4     | P0       | BACKLOG         | (proposed: claude)  | QR-011               | —                                          | —     |
| QR-013 | Presence tracking via Get Chatters snapshots (estimated eligible presence)                                        | 4     | P0       | BACKLOG         | (proposed: claude)  | QR-010               | —                                          | —     |
| QR-014 | Security review: Electron hardening, IPC surface, local API threat model                                          | 1–4   | P1       | READY           | —                   | QR-001               | —                                          | —     |
| QR-015 | STAR CITIZEN QUIZ! rebuild — design doc (rules, subscriber shield, ships crashing into asteroids)                 | 7     | P1       | BLOCKED         | —                   | owner question files | —                                          | —     |
| QR-016 | Cinematic race engine prototype (Three.js/R3F, solar storm, placeholder ships)                                    | 5     | P1       | BACKLOG         | (proposed: claude)  | QR-005               | —                                          | —     |
| QR-017 | OBS overlay server (localhost Fastify + WebSocket, read-only routes)                                              | 6     | P1       | BACKLOG         | (proposed: claude)  | QR-001               | —                                          | —     |
| QR-018 | NOVA AI adapter — inspect `0zzyt0/NOVA-AI`, then define event interface                                           | 7     | P2       | BACKLOG         | —                   | QR-017               | —                                          | —     |
| QR-019 | UI: light theme, dashboard widget rearranging, QP/ticket admin dialogs                                            | 1–2   | P2       | BACKLOG         | —                   | QR-001               | —                                          | —     |
| QR-020 | Backup & restore UI, CSV/JSON export, GDPR export/delete                                                          | 8     | P2       | BACKLOG         | —                   | QR-001               | —                                          | —     |
| QR-021 | Owner: install the CI Windows build and report results                                                            | 1     | P1       | BLOCKED         | owner               | QR-001 CI artifact   | —                                          | —     |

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
