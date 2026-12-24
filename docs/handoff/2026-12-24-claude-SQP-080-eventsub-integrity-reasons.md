# Handoff — SQP-080 EventSub integrity reasons (Claude, 2026-12-24)

## Problem

Owner's third live log (run #50) had an EventSub `IntegrityError` with `details=None`: `crates/suit-twitch/src/eventsub/protocol.rs` rejected notifications with a bare `invalid()`, so the log could not say which check failed. Muse flagged it in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026853062) as the rest of SQP-078.

## Fix

- Every rejection in `protocol.rs` uses a static reason: `eventsub_json`, `eventsub_payload`, `eventsub_message_timestamp`, `eventsub_message_age` (+ `ageMs`), `eventsub_opaque_id` (+ `field`), `eventsub_unknown_subscription`, `eventsub_unknown_topic`, `eventsub_message_type`, `eventsub_metadata_topic`, `eventsub_event_broadcaster`, `eventsub_event_field` (+ `field`), `eventsub_event_shape`, `eventsub_hype_train_window`, `eventsub_online_started_in_future` (+ `aheadMs`). Existing reasons (`eventsub_condition`, `user_id`, …) are kept.
- Notification errors also carry the event `kind` (e.g. `channel.subscribe`).
- Only static names and clock deltas; never ids, logins, cursors or timestamps.
- No behaviour change: the same messages are accepted and rejected. `socket.rs` is untouched.

## Note for a later task

`stream.online` is rejected when `started_at` is after `min(message_timestamp, now)` with no margin (Muse 8026853062). If the log now shows `eventsub_online_started_in_future` with a small `aheadMs`, a bounded skew tolerance is the follow-up.

## Tests

`every_integrity_rejection_carries_a_static_reason` (eventsub/tests.rs): 12 rejection paths plus envelope cases check the reason, `kind`, `field`, `ageMs`/`aheadMs`, and that no bad value leaks.

## What Owner should test

Nothing new to click. If an EventSub message is rejected, the diagnostic log now shows `reason=eventsub_…` instead of `details=None`.
