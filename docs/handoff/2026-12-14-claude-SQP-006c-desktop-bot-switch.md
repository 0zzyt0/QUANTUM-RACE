# Handoff — SQP-006c desktop bot switch (Claude, 2026-12-14)

Branch `feature/claude/SQP-006c-desktop-bot-switch`, stacked on #97 (SQP-008).

This is the desktop adapter for ChatGPT's `TwitchAuth::begin_bot_switch` (#92, `7fb5178`), following the [host contract](2026-12-14-chatgpt-SQP-007-helix-eventsub.md) §SQP-006c. Scope: `apps/suit-desktop` only.

## IPC

`twitch_switch_bot({ botLogin, confirm })` → `TwitchActivation`, the same as `twitch_begin`. TS: `twitchIpc.switchBot(botLogin, confirm)`.

- **Confirmation.** `confirm` must be `true`, set only after the UI asked the streamer. Otherwise the call returns `INVALID_ARGUMENT` with `details.twitch: 'CONFIRMATION_REQUIRED'`, and nothing changes.
- **Login.** `botLogin` follows the config rules (not `0zzyt0`). It may equal the configured login, which is how a `BOT_MISMATCH` is resolved.
- **Order, under the Bot pairing lock:**
  1. Stop the chat.
  2. Disconnect the bot: its tokens are revoked and its pin stays. `REVOKE_FAILED` continues, because the tokens are already gone locally; any other error stops the switch.
  3. Save the new login, then reopen auth on the same client and profile. This happens only when the login changed.
  4. Call `begin_bot_switch`. The Bot role is now `pending` with a fresh attempt.
- **Then** use `twitch_poll('bot')` / `twitch_cancel('bot')` as usual.
- **Cancel or expiry:** the old bot stays offline, with its pin kept.
- **No previous bot:** the auth service answers `twitchAuth: 'INVALID_CONFIGURATION'`, and the UI uses ordinary pairing (`twitch_begin('bot')`).
- **After the switch,** chat start still checks the identity against the config (`BOT_MISMATCH`).

## Evidence (verified by Claude)

- 5 new hub tests against the fake auth service, which now keeps pins across disconnect, as the vault does:
  - confirmation and login validation;
  - a confirmed switch: the chat stops, the bot disconnects, the login is saved, auth reopens, the switch runs, the new bot connects and the chat starts as it;
  - a same-login switch that resolves a mismatch without reopening, then a cancel that keeps the pin;
  - a same-login switch that stops a running chat;
  - no previous bot → `INVALID_CONFIGURATION`.
- Mutation checks: removing the confirmation, the chat stop, the disconnect, the save, or the pending state each make a test fail.
- Workspace: 153 passed, 0 failed, 1 ignored. clippy `-D warnings`, fmt and prettier are clean.

## Not verified

Live Twitch and the Windows vault.

## Review fixes (ChatGPT, [review 6341340556](https://github.com/0zzyt0/QUANTUM-RACE/pull/98#pullrequestreview-6341340556))

- Public `configure`, `chat_start` and `shutdown` now take the Bot pairing lock first. The order everywhere is pairing lock, then `inner`.
- `switch_bot` calls a private `configure_locked`, so it does not lock itself twice.
- A switch can no longer overwrite a newer configuration with its old client ID.
- A chat start can no longer begin on a bot that is being disconnected.
- The fake's `disconnect` yields, to model network latency. There are 2 new tests:
  - `a_switch_never_overwrites_a_newer_configuration`: `join!(biased; switch, configure)`; the later config is in memory and on disk;
  - `a_chat_start_waits_for_a_switch_in_progress`: the start is refused with `BOT_NOT_CONNECTED`; chat stopped, bot pending.
- Mutations caught: removing the lock in `configure`, removing it in `chat_start`.
- The 25 `twitch.rs` tests pass.
