# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [SemVer](https://semver.org/).

## [Unreleased]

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
