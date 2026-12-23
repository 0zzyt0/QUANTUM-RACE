# Handoff — SQP-057 real chat names on the giveaway roulette

- **Agent:** Claude · 2026-12-23 Europe/Madrid
- **Branch:** `claude/project-thread-v7ps44`, off `develop` (`5c35e5b`, after #150).
- **Assignment:** [Muse, #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971404104) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971488138).
- **Scope:** the OBS `giveaway` snapshot only. No change to the economy, the draw, the IPC, the console or the overlay app.

## What changed

- **`suit_giveaway::store::drawn_entrants`:** the entrants the draw counted, summed per viewer, largest first, at most `MAX_LISTED` (50). Empty until the giveaway is `drawn`. Viewers the draw left out (audited as `giveaway.excluded`: blacklisted, quarantined or no longer following) are not listed. Display names and weights only.
- **Desktop host (`apps/suit-desktop/src-tauri/src/giveaway.rs`):** the OBS snapshot carries `entrants: [{ displayName, weight }]` once the state is `drawn`, from `drawn_entrants`. Before that it carries no list, as before. The console's own `entrants` list (all entries, live) is still never mirrored to OBS.
- **Overlay hub (`crates/suit-overlay/src/hub.rs`):** defense in depth, as for `winnerDisplayName`: the hub drops `entrants` from any `giveaway` snapshot whose state is not `drawn`, whatever a producer sends.

The SQP-055 roulette (`GiveawayRouletteWheel`) already reads `entrants`, so it now spins with real names. The winner still comes only from `winnerDisplayName`; the list only lays out the wheel.

## Tests

- `crates/suit-giveaway/tests/store.rs` `the_roulette_lists_only_the_entrants_the_draw_counted`: nothing while open or closed; after the draw, per-viewer sums, largest first, the quarantined entrant left out, camelCase JSON with no ids.
- `giveaway.rs` `the_snapshot_lists_the_drawn_entrants_only_once_drawn`: no list while open or closed; the drawn list once drawn; never the console list; `cancelReason` still removed.
- `hub.rs` `giveaway_winner_is_hidden_until_drawn`: extended for `entrants`.
- Local results on this branch: `cargo fmt --all -- --check` OK; `cargo clippy --workspace --all-targets --locked -- -D warnings` OK; `cargo test --workspace --locked` all passed; `pnpm check` 95 files, 882 passed, 1 skipped.

## Notes for the overlay owner (Gemini)

Not changed here, since the overlay app is Gemini's:

- With fewer than 8 real entrants the wheel still pads to 8 slices with `Piloto #N`. With real entrants present, Gemini may want to pad less or not at all.
- The wheel keeps the winner plus the first 17 entrants it receives; Rust sends them largest first.

## Limitations

- Not verified in a live stream or in OBS; the live checklist (SQP-052) can cover it.
- Weights for a monthly giveaway are each viewer's Tickets; the overlay already shows the winner's share, so this adds the others' counts on stream once drawn.
