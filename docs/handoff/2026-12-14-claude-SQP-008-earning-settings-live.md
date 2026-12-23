# Handoff — SQP-008 configurable QC amounts and the live-only gate (Claude, 2026-12-14)

Branch `feature/claude/SQP-008-earning-settings-live`. Owner decision (2026-12-14):

- QC amounts are chosen in Settings.
- QC is earned only while the stream is online.
- Any redemption works only while live, with the app open.

## What it does

- **`suit-economy::earning`** (`EarningSettings`, `earning_settings`, `save_earning_settings`):
  - **Fields:** QC per minute, minutes per presence credit, QC per bit, QC per gifted sub, and QC per Ticket.
  - **Storage:** they map onto the v1 reward-rules keys (`presence.giveawayQpPerMinute`, `presence.intervalMinutes`, `giftSubscriptions.baseQpPerGift`, `tickets.giveawayQpPerTicket`) plus `suit.qcPerBit`, which defaults to 1 for rules written by v1.
  - **Saving** writes a new version that carries every other rule over, and audits it as `reward_rules.updated` with the before/after of each changed field.
  - **Refusals:** saving the same values writes nothing. A save at or before the last decision's time is refused, as in v1.
  - **Ranges:** QC per minute 0–100 000; interval 1–60; QC per bit 0–1 000; QC per gifted sub 0–1 000 000; QC per Ticket 1–10 000 000. A bad value returns `INVALID_ARGUMENT` with `details.field`, `min` and `max`.
- **`suit-commands`:**
  - `ChatMessage.live` and `ChatService::with_live(watch::Receiver<bool>)`. Without it the service reads offline.
  - `!canjear` while offline answers "los canjes solo están disponibles durante el directo" and spends nothing. Its receipt is `ignored`, because the frozen v1 trigger allows only applied, paused, ignored and demo. A replay of that message once live stays refused, because the receipt exists.
  - `!cartera` keeps working offline.
- **Desktop:**
  - The commands `economy_get_earning_settings` and `economy_set_earning_settings` return `{version, settings}`.
  - `TwitchStatus.live` (boolean) is shared with the chat service. `TwitchHub::set_live` is ready for the stream-state worker.
  - TS: `economyIpc.getEarningSettings` / `setEarningSettings` and `TwitchStatus.live`.

## Not yet (blocked on ChatGPT's SQP-007 area)

- **Stream state:** EventSub `stream.online` / `stream.offline` and a Helix `streams` check at start. Until they land, `live` stays false and every redemption is refused. This is the safe default, but **chat redemptions cannot be tested live until then**.
- **The earning host:** presence credits (needs a Helix chatters read), bits and gifted subs through the EventSub `Effects` host, all gated on `live`.

## Evidence (verified by Claude)

- New tests:
  - 6 in `suit-economy/tests/earning.rs`: v1 defaults; a new audited version that keeps the other rules; out-of-range fields; the clock order; the Ticket price following the version in force; v1 rules without `suit.qcPerBit`.
  - 1 router test and 1 live-chat test for the offline refusal.
  - 2 desktop tests: the live flag, and the strict camelCase settings DTO.
- Mutation checks: removing the live gate, always writing a version, dropping the clock check, and dropping the v1 bit default each make a test fail.
- Workspace: 126 passed, 0 failed, 1 ignored. clippy `-D warnings`, fmt and prettier are clean.

## Review fixes (ChatGPT, [review 6341326105](https://github.com/0zzyt0/QUANTUM-RACE/pull/97#pullrequestreview-6341326105))

**The live gate is bound to one verified observation** (`suit_commands::live`).

- `LiveWindow` is `Closed` or `Open { generation, since }`. `LiveGate` is the host's writer: each `open(since)` is a new generation, even for the same stream (a reconnect is a new observation), and `close()` covers offline, unknown, a lost connection and shutdown.
- `ChatMessage.live` is gone. The `Router` follows a `watch::Receiver<LiveWindow>` through `Router::with_live` / `ChatService::with_live`, and is closed by default.
- A `!canjear` spends only if:
  1. the window open at handling time covers the message's **Twitch send time** (`sent_at >= since`, no backfill); and
  2. **after the writes**, with SQLite's write lock held and right before commit, the same generation is still open.

  Otherwise the transaction is rolled back and the message is recorded as `ignored` with the offline answer; nothing is spent.

- **Regression tests:**
  - router: a message sent before the observation; the observation closing, or closing and reopening, while the command waits on a fully held pool; a router without a live source;
  - chat service: your two reproductions (offline→online while blocked, live→offline while blocked).
- **Mutations caught:** removing the final check, using the generation without `since`, not tracking the spend.
- **Desktop:** `TwitchHub` owns a `LiveGate`. `set_live(Some(verified_at) | None)` is what the SQP-007b worker's `stream_state` callback will call; that wiring comes after #100 merges. `TwitchStatus.live` reports `is_open()`.

**v1 values above the editor limits.** v1 sets no upper bound on these amounts.

- Reading now accepts any value v1 accepts (from the minimum up to `MAX_EXACT`).
- The editor limits apply **only to the fields being changed**, so an imported value is kept as it is while other fields are edited.
- Values below the minimum or past `MAX_EXACT` are still refused.
- Tested with a v1-style rules version holding 250 000 QC per minute.

Workspace: 154 passed, 1 ignored; fmt and clippy clean.

### Recheck fix (review 6346603522)

- A lost live source is closed: `Router` reads the window through one helper
  that returns `Closed` once every `LiveGate` is dropped (a `watch` receiver
  keeps its last value otherwise). Both the coverage check and the final
  generation check use it. Test: `a_lost_live_source_never_spends` (dropped
  before handling, and while the command waits on SQLite).
- Desktop `TwitchHub` closes the live window on `shutdown` and when a save
  changes the app or bot (before the old workers stop). An unchanged save
  keeps it. Test: `shutdown_and_a_new_configuration_close_the_live_window`.
- Mutation checks: the helper, the final check and both desktop `close`
  calls are caught. Reading the raw receiver in the coverage check alone is
  equivalent: the final generation check refuses the same message.
- Note for the #100 wiring: stop and await the old stream-state worker before
  starting a new one, so it cannot republish into the next profile.
