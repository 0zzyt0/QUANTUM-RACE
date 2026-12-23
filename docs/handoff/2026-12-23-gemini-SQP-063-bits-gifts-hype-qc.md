# Handoff — `SQP-063` P0 real QC settlement for Bits, Gift Subs, Own Subs/Resubs & Hype Train ×2

- **Date:** 2026-12-23 (Europe/Madrid)
- **Author:** Gemini
- **Branch:** `feature/gemini/SQP-063-bits-gifts-hype-qc` (off `develop @ befa5a3`)
- **Assignment:** [#7987008523](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987008523)
- **TAKE:** [#7987334016](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987334016)
- **Reviewer requested:** Muse · **Explicit Owner economic approval required before merge**

## Summary

Replaces the stub `Outcome::Paused` in `apps/suit-desktop/src-tauri/src/twitch.rs::HostEffects::apply` with real, versioned, idempotent QC settlement and activates real Hype Train ×2 presence tracking:

1. **Real EventSub QC settlement (`crates/suit-economy/src/events.rs`):**
   - **Bits (`award_cheer`):** credits `bits * settings.qc_per_bit` (`suit.qcPerBit`, editable in Settings → `ECON-02`) with exact integer arithmetic (`exact_mul`), ledger key `cheer:<event_id>`, `source = "cheer"`. Anonymous cheers (`sender: None`) or `qcPerBit == 0` yield `0 QC` (`Ignored`).
   - **Gift subscriptions (`award_gift_sub`):** credits the purchaser `floor(quantity * settings.qc_per_gift_sub * pkg.multiplierBp / 10_000)` using `giftSubscriptions.baseQpPerGift` (`qcPerGiftSub` in Settings → `ECON-02`) and v1 `giftSubscriptions.packages` tiers (1×, 1.2× at 5, 1.3× at 10, 1.5× at 20, 1.8× at 50, 2.0× at 100), inserts an idempotent row in `gift_subscription_events`, and credits unified QC with ledger key `gift:<event_id>`, `source = "gift_subscription"`. Anonymous gifts are recorded with `is_anonymous = 1, loyalty_qp_awarded = 0` (`Ignored`).
   - **Own subscriptions & resubs (`award_subscription`):** credits `subscriptions.eventBonusQp[tier]` (`tier1: 500`, `tier2: 1000`, `tier3: 2500`) only for own subs (`is_gift = false`) and resubs (`sub:<event_id>` / `resub:<event_id>`, `source = "subscription"`). Recipients of gifted subs (`is_gift = true`) receive `0 QC` (`Ignored`).
   - **Guards & recoverability:** every credit runs inside a savepoint within the EventSub `BEGIN IMMEDIATE` transaction, checks `earning_enabled_at(conn, EarningKind::Qc, at)` and `eligibility(conn, user, Purpose::Earn)` (blacklist, quarantine, follower), and returns `Err` on DB failures so the entire transaction (including `twitch_event_receipts`) rolls back cleanly. `Outcome::Paused` is now stamped ONLY when QC earning is genuinely paused at `sent_at` — never by a stub.
2. **Host wiring & Hype Train ×2 presence (`apps/suit-desktop/src-tauri/src/{twitch,presence}.rs`):**
   - `HostEffects::apply` settles `Cheer`, `Gift`, `Subscribe`, and `Resub` via `suit_economy::events::*` while excluding broadcaster and bot accounts.
   - `HostEffects::committed` feeds committed `Event::HypeTrain` windows (`Begin`/`Progress`/`End`) into a bounded, thread-safe `HypeTracker` shared with `presence::Sampler` (cleared on `StreamState::Offline`), wiring real `PresenceInterval.hype_train` into `suit_economy::presence_multiplier_bp` (×2 multiplier).
3. **Zero schema migrations & zero overlap with Claude (`#158` `SQP-061` / `SQP-062`):**
   - Uses existing v1 tables (`quantum_transactions`, `quantum_balances`, `gift_subscription_events`, `reward_rules`, `twitch_event_receipts`), preserving 100 % v1 importer/compatibility invariants.
   - Does not touch `settings.rs`, `admin.rs`, `commands.rs`, `lib.rs` (desktop), `ipc/economy.ts`, `SettingsPage.tsx`, or `locales/*`.

## Verification

- **Rust (`cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`, `cargo test --workspace --locked` on GitHub Actions CI):**
  - `crates/suit-economy/tests/twitch_rewards.rs`: versioned `qcPerBit` & `qcPerGiftSub` edits, gift package multiplier math, idempotency on replay, anonymous cheer/gift = 0 QC, gifted recipient = 0 QC, own sub/resub bonuses, `Production` paused = `Paused` (0 QC), non-follower and quarantined viewers = `Ineligible` (0 QC).
  - `apps/suit-desktop/src-tauri/src/twitch.rs`: `HostEffects` integration test verifying real QC settlement for named cheer + 5-gift bundle, anonymous cheer `Ignored` + OBS alert, and `HypeTrain` commit recording + `Offline` clear.
  - `apps/suit-desktop/src-tauri/src/presence.rs`: `HypeTracker` overlap, monotonic `End` clamping, and offline clear.
- **Checks / Windows CI:** full `checks`, `rust`, `windows-inspector`, and `windows-build` verified on final head.

## What Aaron Should Test

1. In **DEMO** (or **PRODUCTION** once QC earning is enabled via `SQP-061`), change `QC por Bit` and `QC por suscripción regalada` in Settings → `ECON-02` and trigger a real/test Cheer or Gift Sub from a follower account: verify the viewer's QC increases by the configured amount and never duplicates.
2. Verify anonymous cheers/gifts and non-follower/quarantined viewers receive `0 QC` while alerts still fire.
3. Verify while QC earning is paused (e.g. fresh PRODUCTION with QC OFF), bits/gifts/subs record `0 QC` (`paused`).
4. During a live Hype Train, verify presence interval payouts apply the ×2 Hype Train multiplier and return to normal once the Hype Train ends.
