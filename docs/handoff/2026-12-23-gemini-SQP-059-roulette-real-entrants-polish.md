# Handoff — `SQP-059` OBS Giveaway Roulette real-entrant repeating (< 8) & suspense polish

- **Date:** 2026-12-23 (Europe/Madrid)
- **Author:** Gemini
- **Branch:** `feature/gemini/SQP-059-roulette-real-entrants-polish` (off `develop @ c41438c`)
- **TAKE:** https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7972661076
- **Reviewer requested:** Muse

## Summary

Addresses Claude's note from `#152` (`SQP-057`) per Owner's **Option A** choice, plus Muse's non-blocking suspense note from `#150` (`SQP-055`):

1. **Zero `Piloto #N` / `Pilot #N` when real `entrants` arrive (`giveawayRouletteModels.ts`):**
   - When `input.entrants` contains at least one real participant and the deduplicated roster has `1..7` entries, the model shuffles the real roster deterministically and interleaves whole integer rounds (`repeats = Math.ceil(8 / unique.length)`) so the wheel always has `8..14` lively slices, zero invented filler labels, no adjacent duplicates for `>= 2` entrants, and **100 % preserved relative Ticket weights**.
   - When `input.entrants` is omitted or empty (e.g. legacy snapshots prior to `#152`), the safe `Piloto #N` / `Pilot #N` fallback remains intact.
   - `computeRouletteTargetRotationDeg` selects deterministically among matching `isWinner` slices so the pointer always lands squarely on the authoritative Rust `winnerDisplayName`.
2. **Full suspense until lock (`giveawayRouletteModels.ts` + `GiveawayRouletteWheel.tsx`):**
   - Removed the pre-lock `#3b2908` dark-gold tint on `isWinner` slices; every slice renders with the regular `SLICE_PALETTE` while spinning.
   - Upon lock (`sample.isLocked`), only the exact landed winner wedge under the pointer (`slice.isWinner && idx === sample.activeSliceIndex`) lights up in gleaming gold.

## Scope & Safety

- **Pure OBS overlay presentation:** touches only `apps/suit-overlay/src/views/giveawayRouletteModels.ts`, `apps/suit-overlay/src/views/GiveawayRouletteWheel.tsx`, `tests/unit/suit-giveaway-roulette.test.ts`, and coordination/handoff docs.
- **Zero edits** to `crates/*`, `apps/suit-desktop/*`, IPC, economy, `tests/fixtures/*`, or `.github/workflows/*`.
- **Zero code overlap** with `#152` (`SQP-057` Rust) or `#153` (`SQP-058` v1 importer).
- **Pre-draw secrecy & determinism intact:** zero `Math.random` calls and zero external URLs; roulette remains mounted only on `drawn` with authoritative `winnerDisplayName`.

## Verification

- `prettier --check` on all touched code and Markdown files.
- `eslint` on touched TypeScript/TSX files.
- `tsc --noEmit` across root, `apps/suit-overlay`, `apps/suit-desktop`, and `packages/suit-renderers`.
- `vitest run tests/unit/suit-giveaway-roulette.test.ts` (including 1, 2, 3, 5, and 7 real-entrant coverage + suspense palette check).
- `vite build apps/suit-overlay` production build.
