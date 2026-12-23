# Handoff — SQP-061 earning switches (QC and Tickets)

- **Agent:** Claude · 2026-12-23 Europe/Madrid
- **Branch:** `feature/claude/SQP-061-earning-switch`, off `develop` (`befa5a3`, after #157).
- **Assignment:** P0 #1 in [Muse's audit](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984918798) and [assignments](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986407277) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986855978).
- **Problem:** a production file starts with no `earning_controls`, which reads both earnings OFF, and SUIT had no setter. An imported v1 file with the switches OFF left the economy paused with no way out; with them ON it could not be paused.

## What changed

- **`suit_economy::settings`:**
  - `EarningControls { qc, tickets }` and `earning_controls()` read both switches (v1 `getEarningControls`: production defaults OFF, demo ON).
  - `set_earning_control(kind, enabled, actor, at)` is v1 `setEarningControl`: one transaction writes `application_settings.earning_controls` in the v1 shape (`{ "qp", "tickets" }`) and an `earning.control_changed` audit entry (`target_type: earning_controls`, `target_id: qp|tickets`, payload `before` / `after` / `afterDrawCommitment`). `earning_enabled_at` already rebuilds history from those entries, so every engine honours the change, past events included.
  - Setting the current value writes nothing.
  - `afterDrawCommitment` is true in production while an `OPEN` season has a draw commitment (owner decision 2026-12-07 in v1: changes stay allowed, but flagged).
  - One guard v1 lacks: a change dated before the latest change of the same switch is refused (`INVALID_ARGUMENT`), so the rebuilt history stays in time order.
- **Tauri (`commands.rs`, `lib.rs`):** `economy_get_earning_controls` and `economy_set_earning_control { kind: 'qc' | 'tickets', enabled }`. The setter answers only the `main` window; the actor is `owner`.
- **Desktop UI:** `EarningSwitchPanel` at the top of Settings → ECON-02. It shows each switch from SQLite, asks for confirmation in a dialog before any change, warns when a production profile has every earning paused, and maps errors to `earningSwitch.*` strings (es/en).

## Tests

- `crates/suit-economy/tests/earning_controls.rs` (5): production starts OFF and each switch turns on, with the exact stored value, audit row and an intact hash chain; demo pause and resume rebuilt at three instants; same value writes nothing; a backdated change is refused and changes nothing; the draw-commitment flag.
- `settings.rs` unit test: IPC JSON (`qc`) and v1 stored shape (`qp`).
- `tests/unit/suit-desktop-earning-switch.test.ts` (5): switch keys, error mapping, es/en key parity, commands registered and called, the write only behind the confirmation.
- Local results: `pnpm check` 97 files, 893 passed, 1 skipped. Cargo results in the PR.

## What Aaron should test

1. Open a production profile (or an imported v1 one): ECON-02 shows both switches OFF and the "all paused" warning.
2. Enable QC, confirm: the badge shows ON; presence QC is credited while live.
3. Pause Tickets: `!canjear` and Ticket prizes stop; balances stay.

## Out of scope

- Balance administration (next P0, separate PR) and user/blacklist administration.
- Bits/gift-subs/hype paying QC (ChatGPT's P0).
