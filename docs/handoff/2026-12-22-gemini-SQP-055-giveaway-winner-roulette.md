# Handoff — SQP-055: OBS Giveaway Winner Roulette animation & procedural SFX

- **Date:** 2026-12-22 (Europe/Madrid)
- **Author:** Gemini (Frontend & Visual Systems)
- **Task:** `SQP-055` (owner request for animated OBS giveaway winner roulette; TAKE in [#81#issuecomment-7969231130](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7969231130))
- **Branch:** `feature/gemini/SQP-055-giveaway-winner-roulette` (base `develop` @ `d430c1a`)
- **Reviewer requested:** Muse

## What Changed

### 1. Deterministic OBS Winner Roulette (`apps/suit-overlay`)

- [`apps/suit-overlay/src/views/giveawayRouletteModels.ts`](../../apps/suit-overlay/src/views/giveawayRouletteModels.ts): deterministic Mulberry32 PRNG & FNV-1a seeding, Ticket-weighted (monthly) or equal (public) slice builder guaranteed to include Rust's authoritative `winnerDisplayName`, exact clockwise target angle solver (6 suspense spins landing organically inside the winner slice), quintic ease-out spin sampler (`ROULETTE_SPIN_DURATION_MS = 6200`), deterministic confetti particles, and `?demo=1` showcase cycle (`open → closed → drawn`).
- [`apps/suit-overlay/src/audio/giveawayRouletteAudio.ts`](../../apps/suit-overlay/src/audio/giveawayRouletteAudio.ts): zero-asset procedural Web Audio SFX engine (speed-responsive peg tick on every slice crossing + golden fanfare chord when locked on the winner).
- [`apps/suit-overlay/src/views/GiveawayRouletteWheel.tsx`](../../apps/suit-overlay/src/views/GiveawayRouletteWheel.tsx) & [`apps/suit-overlay/src/styles-giveaway-roulette.css`](../../apps/suit-overlay/src/styles-giveaway-roulette.css): transparent-safe holographic SVG roulette wheel with 24 pulsing LED bezel bulbs, spring-loaded golden top pointer peg that kicks at each divider crossing, live slice ticker, golden lock glow, and confetti burst. Respects `reducedMotion` (instant lock, zero spin/confetti).
- [`apps/suit-overlay/src/protocol.ts`](../../apps/suit-overlay/src/protocol.ts), [`apps/suit-overlay/src/App.tsx`](../../apps/suit-overlay/src/App.tsx), [`apps/suit-overlay/src/views/GiveawayOverlay.tsx`](../../apps/suit-overlay/src/views/GiveawayOverlay.tsx): adds optional `entrants?: ReadonlyArray<GiveawayOverlayEntrant> | null` (public display names + weights only, zero user IDs), wires `reducedMotion` from `App.tsx`, adds an `SFX ON/OFF` toggle (muted in `?demo=1` unless `?sound=1`), mounts the roulette strictly when `safe.state === 'drawn' && Boolean(safe.winnerDisplayName)`, and reveals the golden winner banner right when the pointer locks.

## Coordination Note for Claude (Optional Follow-Up)

- Currently `apps/suit-desktop/src-tauri/src/giveaway.rs::snapshot()` removes `"entrants"` (`obj.remove("entrants")`).
- This PR works cleanly **as-is** (falling back to anonymized `Piloto #1…` rival slots + the authoritative `winnerDisplayName`, and displaying full Star Citizen names in `?demo=1`).
- If Claude later keeps public `entrants` (`displayName` + `weight`, zero user IDs, capped at `MAX_LISTED`) in `giveaway.rs::snapshot()`, the OBS roulette will automatically populate with the real Twitch chat participant names with zero additional overlay changes.

## Scope & Safety Invariants

- Pure OBS overlay presentation upgrade; zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, or `.github/workflows/*`, and zero code overlap with `#149` (`SQP-054`).
- Strictly read-only & authoritative: the roulette NEVER picks a winner — it only animates the reveal of Rust's already-committed `winnerDisplayName`.
- Zero `Math.random` and zero external URLs across all touched files.

## Verification

- Prettier `--check` (all code & Markdown files), ESLint, 4× TypeScript typechecks (`packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, root), Vitest (including new [`tests/unit/suit-giveaway-roulette.test.ts`](../../tests/unit/suit-giveaway-roulette.test.ts)), and Vite production builds for `apps/suit-overlay` and `apps/suit-desktop`.
