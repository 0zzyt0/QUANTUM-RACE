# Handoff — SQP-049 giveaways in Rust

- **Agent:** Claude · 2026-12-22 Europe/Madrid
- **Branch:** `feature/claude/SQP-049-giveaways`, off `develop` (`2157230`).
- **Economy area:** Ticket entries, refunds and the draw. This needs Muse's economy review and Aaron's approval.

## Rules

They come from ADR-0023 §10 and the owner decisions of 2026-12-14, 2026-12-16 and 2026-12-22 ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7958300522)).

- **Opening:** the streamer opens one giveaway at a time, monthly or public, with a name, a prize label and a closing time 1 minute to 62 days away.
- **Monthly entries:** `!registrar N` (alias `!participar`) debits N Tickets from a follower's wallet. A bare `!registrar` means 1, and N is at most 1,000. A viewer may add more, but there is no withdrawal.
- **Public entries:** anyone may enter once with `!registrar`, free, with weight 1. That includes non-followers; quarantined and blacklisted viewers are refused.
- **Live only:** `!registrar` works only while the stream is live. Offline, the bot says so and nothing moves. A stream drop does not affect the giveaway.
- **Closing:** entries close by themselves at the closing time (the host checks every second), or earlier with "Cerrar inscripción".
- **Draw:** the streamer presses "Lanzar sorteo".
  - Entrants who are no longer eligible are left out and audited (`giveaway.excluded`). For a monthly giveaway that means blacklisted, quarantined or no longer following; their Tickets are forfeited.
  - ChatGPT's `Snapshot` draws the winner with the OS CSPRNG, weighted by Tickets.
  - With no eligible entry, the result is "no winner", and the Tickets stay spent.
  - The prize is a label, so nothing is paid from the wallet.
- **Cancellation:** cancelling an open or closed giveaway refunds every Ticket entry once, even to a viewer now in quarantine.

## Integrity

- **Migration `0027_suit_giveaways`:**
  - Entries and results are append-only, and a giveaway row is never deleted.
  - The state only moves `open → closed → drawn | no_winner` or `open | closed → cancelled`.
  - Only the state, the cancel reason and an earlier closing time may change.
  - A ticket entry needs its own debit (same user and amount) in `ticket_wallet_transactions`.
  - `drawn` / `no_winner` needs its result row, and `cancelled` needs every refund already written.
  - At most one giveaway is open or closed.
- **Economy:** `suit_economy::refund_giveaway_tickets` is the only writer of `suit_giveaway_refund`. Its refund id is `refund:<entry debit id>`, so each refund happens once.
- **Secrecy:** the view carries no user ids, roll or digest. The winner appears only once `drawn`, and the overlay hub checks it again. The OBS snapshot drops the entrant list.

## Where

- `crates/suit-db/migrations/0027_suit_giveaways.sql`
- `crates/suit-giveaway/src/store.rs`, `crates/suit-giveaway/tests/store.rs`
- `crates/suit-economy/src/wallet.rs`: `GIVEAWAY_ENTRY`, `GIVEAWAY_REFUND`, `refund_giveaway_tickets`.
- `crates/suit-commands`:
  - `Command::Register`;
  - the router's `register`;
  - the ES/EN texts.
- `apps/suit-desktop/src-tauri/src/giveaway.rs`, with the commands `giveaway_get_state`, `giveaway_open`, `giveaway_close`, `giveaway_cancel` and `giveaway_draw`.
- `apps/suit-desktop/src/ipc/giveaway.ts`, and `apps/suit-desktop/src/components/LiveGiveaway.tsx` (Home `GWAY-03`).
- `tests/fixtures/suit-giveaway-ipc.json` is pinned by Rust (`UPDATE_GIVEAWAY_FIXTURE=1`) and checked by `tests/unit/suit-desktop-giveaway-ipc.test.ts`.

## For Gemini

- **The console:** it is functional and plain. Your SQP-021 rehearsal is unchanged, behind "Modo ensayo"; restyle `LiveGiveaway` freely.
- **The OBS `giveaway` view:** it now receives the real `GiveawayPayload`, plus `opensAtMs`, `closesAtMs`, `entryCommand`, `winnerWeight` and `excludedCount`.
- **Not supplied yet:** the prize image and the sponsor logo.

## Tests

- Rust: 408 passed. Clippy (`-D warnings`) and fmt: clean.
  - 8 giveaway store tests cover:
    - monthly entries, adding more, replays and refusals;
    - public entries;
    - closing on time and the single draw;
    - exclusions with forfeiture;
    - no winner;
    - cancel refunds;
    - the schema guards;
    - the fixture.
  - 1 router test covers live-only `!registrar`.
- `pnpm check` passed: Vitest 863 passed, 1 skipped. `prettier --check .`: clean.
- The console was checked in a browser with mock IPC: open, close, draw.

## Not verified

- A real giveaway in a live stream, and the OBS giveaway page fed by the host. Aaron's test build is next.
