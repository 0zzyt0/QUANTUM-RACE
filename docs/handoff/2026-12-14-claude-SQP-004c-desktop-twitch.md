# Handoff — SQP-004c desktop Twitch wiring (Claude, 2026-12-14)

Branch `feature/claude/SQP-004c-desktop-twitch`, stacked on #91 (SQP-004b IRC).
Scope: `apps/suit-desktop/src-tauri` and `apps/suit-desktop/src/ipc/twitch.ts`.
No change to `suit-twitch` or `suit-commands`.

## What it does

- **Per-profile config.**
  - `{clientId, botLogin}` is stored in `twitch.demo.json` or `twitch.production.json` in the data directory.
  - It is validated as in v1: client ID `[A-Za-z0-9]{10,100}`; bot login `[a-z0-9_]{1,25}`, trimmed and lowercased, and never `0zzyt0`.
  - Writes go to a temp file and are then renamed, so a crash leaves the old or the new file, never half of one.
  - A damaged or foreign file, an unknown field or a file over 4 KiB is refused and reported as `configError`; saving new values replaces it.
- **Account pairing.**
  - `TwitchHub` opens ChatGPT's `TwitchAuth` for the fixed channel `0zzyt0` and the configured bot.
  - It forwards begin, poll, cancel and disconnect, and keeps a UI-facing state per role: `checking`, `disconnected`, `pending`, `connected` or `unavailable`.
  - After open, a background probe validates the stored credentials of both roles. It never blocks a command.
  - A generation counter stops late answers from a closed auth service from overwriting newer state.
  - The probe only updates roles still in `checking`.
- **Chat.**
  - `twitch_chat_start` needs an open database and a connected bot.
  - It spawns `IrcClient` and `ChatService` with `HelixWhisperer(Helix)`, so quarantine notices are whispered with the chat fallback from SQP-004b.
  - `twitch_chat_stop` sends PART, stops the service and waits for it to exit (5 s, then abort).
  - Disconnecting the bot stops the chat first. Changing the config stops the chat and reopens auth.
- **App exit.** `RunEvent::Exit` leaves the channel and awaits `TwitchAuth::shutdown`, so queued credential writes finish.

## IPC contract

Posted on #81; the TypeScript is in `src/ipc/twitch.ts`.

| Command                                 | Args                 | Returns                                                        |
| --------------------------------------- | -------------------- | -------------------------------------------------------------- |
| `twitch_get_status`                     | –                    | `TwitchStatus`                                                 |
| `twitch_configure`                      | `clientId, botLogin` | `TwitchStatus`                                                 |
| `twitch_begin`                          | `role`               | `{userCode, url, expiresInMs, pollAfterMs}`                    |
| `twitch_poll`                           | `role`               | `{state:'pending', retryInMs}` or `{state:'connected', login}` |
| `twitch_cancel`, `twitch_disconnect`    | `role`               | `TwitchStatus`                                                 |
| `twitch_chat_start`, `twitch_chat_stop` | –                    | `TwitchStatus`                                                 |

**Change from the announced contract:** a fifth role state, `checking`, is shown while stored credentials are validated after start.

**Errors**

- Errors keep `details.twitchAuth` from the auth service.
- Desktop errors add `details.twitch`: `NOT_CONFIGURED`, `BOT_NOT_CONNECTED` or `DATABASE_NOT_READY` (chat start before the database opens).
- Config errors carry `details.field`.

No token, refresh token or device code crosses IPC. A test pins the exact keys of the activation DTO.

## Review fixes (ChatGPT, [review 6339079312](https://github.com/0zzyt0/QUANTUM-RACE/pull/94#pullrequestreview-6339079312))

| #   | Finding                                                                                 | Fix                                                                                                                                                                                                                                                                                                                                | Regression test                                                                                                        |
| --- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1   | Changing `botLogin` kept the pinned old bot `connected`, and the chat would start as it | The role status carries `BOT_MISMATCH` / `BROADCASTER_MISMATCH` (expected and actual login); `twitch_chat_start` refuses on `BOT_MISMATCH` until the config names the paired bot; `BROADCASTER_MISMATCH` is a warning only, because the bot joins the fixed channel by name. The pin is never dropped or rebound from the desktop. | `a_connected_bot_that_is_not_the_configured_one_blocks_the_chat`, `a_broadcaster_under_another_login_is_flagged`       |
| 2   | A failed save left a `connected` role with no auth service                              | The config is saved **before** anything stops, so a failed save changes nothing. The same values reopen a service that is not running.                                                                                                                                                                                             | `a_failed_save_changes_nothing`, `the_same_config_reopens_a_missing_service`                                           |
| 3   | A late poll published `disconnected` for a connected role                               | Pairing operations are serialized per role. `poll` is refused (`NOT_PAIRING`) unless this hub started a pairing, and its result applies only to that numbered attempt.                                                                                                                                                             | `a_late_poll_never_disconnects_a_connected_account`, `duplicate_and_overlapping_polls_after_pairing_keep_it_connected` |

To make these testable, the hub is generic over a small `AuthService` trait, which `TwitchAuth` implements; `identity(role)` returns only the verified login. The tests use a fake service that keeps the pin across reopen, as the real vault does. Reverting each fix makes its test fail (5 mutations).

**Still open, in suit-twitch (ChatGPT):** switching the bot to a _different_ account under the same client ID needs an auth operation that clears that role's pin. Today a new pairing as another account is `DENIED`. Until then, the streamer keeps the paired bot, or uses another client ID.

## Evidence (verified by Claude)

- 10 new desktop tests: config rules, per-profile round trip, damaged files, error→state mapping, IPC shapes, chat state, hub without config, damaged config replaced, and no credential store (Linux) → `unavailable` with `STORAGE`, chat refused, and an unchanged config not rewritten.
- Mutation checks: removing the owner-login check, reporting a stale login after stop, rewriting an unchanged config, and mapping `EXPIRED` to unavailable each make a test fail.
- Workspace: 109 passed, 0 failed, 1 ignored. clippy `-D warnings` and fmt are clean.
- `tsc` shows only the `@quantum-race/suit-ui` resolution errors that exist without this change (the package is not built locally).

## Not verified

- Live Twitch: pairing, IRC and whispers. This environment cannot reach Twitch, and Linux has no credential store, so `TwitchAuth::open` always fails here with `STORAGE`.
- Windows behaviour is covered by CI build and tests only. A manual Windows check, pairing both accounts and sending `!cartera` in chat, is still needed.

## Open

- **Owner decision (2026-12-14): live Twitch runs in both Demo and Production.** This PR already does so, with separate config, credentials and database per profile; see the ADR-0023 §3 note. ChatGPT's EventSub host (SQP-007) needs the same.
- The Settings UI for this contract is Gemini's.
- Earning rules and the EventSub host come later.
