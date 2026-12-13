# Handoff — QR-053 Recompensas de Sub (Claude, 2026-12-08)

Branch `feature/claude/QR-053-sub-rewards` (from integration d033d63). Status: **REVIEW_REQUIRED**.

## What was built

- **Resubs:** `packages/twitch-sdk/src/eventsub.ts` subscribes to `channel.subscription.message` v1 (broadcaster role; scope `channel:read:subscriptions`, already granted) and parses user, tier and `cumulative_months` (1–1200). `processTwitchNotice` pays the tier's `subscriptions.eventBonusQp` once (receipt + `sub:<messageId>` ledger id), `paused` while QP earning is off at the event time. `channel.subscribe` is only sent by Twitch for new subs, so a resub is never paid twice.
- **History:** migration **0020** `subscription_events` (append-only: no update, delete or replace; integer `at`, non-negative QP). Written in the same transaction as the receipt/reward for sub, resub (months), gift bundle (quantity, anonymous → no user), gift_received, end; outcome `applied` / `paused` / `demo`.
- **Main:** `apps/desktop/src/main/sub-rewards.ts` — `recordSubEvent`, `subOverview` (active by tier + gifted, calendar-month summary in the configured time zone, recent list without per-recipient rows), `simulateSubEvent` (DEMO only; same reward functions as live events). IPC `subs.overview`, `subs.simulate`.
- **Page** `pages/sections/SubRewards.tsx`: stats, rules editor (sub bonus per tier, loyalty QP/min per category, gift base QP and packages, add/remove, sorted on save) saved through `config.save` (native before → after confirmation, audited, new rule version), history, DEMO simulator. Nav badge "F4" removed.
- Quiz audio now imports `AudioCue`/`AudioEvent` from `@quantum-race/shared` (d033d63, no behaviour change).

## Unchanged guarantees

Loyalty QP only — no giveaway QP, tickets or odds. Anonymous gifts never identified. Received gifts pay nobody. Demo never receives real Twitch events; the simulator refuses the real database.

## Tests

`tests/integration/sub-rewards.test.ts` (3) and the resub parser test in `eventsub.test.ts`. Full suite 539 passed / 1 skipped; typecheck, lint, Prettier clean. Manual: Electron screenshot of the page in DEMO.

## Not done

- OBS on-stream alerts for subs/gifts (spec §10: "QUANTUM ENERGY SURGE" …) — next, after the owner says how they want them.
- Real Twitch validation of resub events.
