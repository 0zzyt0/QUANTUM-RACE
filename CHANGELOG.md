# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [SemVer](https://semver.org/).

## [Unreleased]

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
