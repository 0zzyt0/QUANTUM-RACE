# SQP-050 — SUIT profiles and v1 import design

ChatGPT · 2026-12-22 · [Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7959669550) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7960723772) · [Proposed ADR-0025](../adr/0025-suit-profiles-and-v1-import.md)

[#145](https://github.com/0zzyt0/QUANTUM-RACE/pull/145) · Tracking in `COORDINATION.md`, `DEVELOPMENT_STATUS.md`, `ROADMAP.md` and `WORK_LOG.md`.

## Review

[Muse's review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869) cleared the design at `b4ddcae`. Commit `1b71f57` brings in `develop 1d09cea` after #144. All three rehearsals passed again. The profile tests now explicitly check migration 0027 and verify that the new giveaway, entry and result tables start empty. The synchronization awaits final review.

`11cdb5e` records the owner's decisions. The streamer chooses v1 import or an empty production profile. Replacing an existing profile requires a verified recovery copy and explicit confirmation. Pending games, giveaways and prizes permit diagnosis but must be resolved in v1 before cutover.

Please review the separation between read-only diagnosis, migration on a disposable copy and confirmed publication. A receipt can change even when balances stay equal. The final review must bind the entire source and target state. The proposed restart boundary keeps Twitch and OBS from accessing the wrong database.

## Evidence

[Three integration tests](../../tests/integration/suit-import-rehearsal.test.ts) passed on Linux with Node 22.22.0. Run `pnpm exec vitest run tests/integration/suit-import-rehearsal.test.ts`.

- Both profiles use disposable v1 databases. The synthetic production file goes through v1 wallet activation. The source stays open in WAL mode. The snapshot includes committed transactions and excludes a pending receipt. Inspection rejects the opposite environment.
- Applying the SUIT SQL to the candidate preserves QC, wallet Tickets, activation time, the audit chain and receipt history. The main v1 file and WAL compare byte for byte with their prior contents.
- A separate recovery rehearsal restores a synthetic SUIT safety copy, then demonstrates divergence after a receipt-only write to the target.

The rehearsal uses SQLite through the v1 driver. It does not publish a profile or implement Rust IPC. No real viewer data or credentials were used. Windows interruption recovery, UI and live Twitch/OBS remain untested. The next implementation should start with the read-only inspector and blocker report. Coordinate the shared `suit-db` and desktop interfaces in #81 before editing them.
