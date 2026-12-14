# Handoff — SQP-004b Twitch chat connection (Claude, 2026-12-14)

Branch `feature/claude/SQP-004b-irc`, stacked on SQP-004a (#88) and synced with develop (`0605cc6`, with #83 OAuth and #87 whispers).

## What was built

- **`suit-twitch::irc` (Claude's module):**
  - `IrcClient::spawn(tokens, channel)`: one task owns the connection to `irc.chat.twitch.tv:6697` over TLS (rustls, `aws-lc-rs`, platform certificate verifier, as reqwest).
  - **Login:** every connect asks `TokenSource::bot_token()` for a fresh token, sends `CAP REQ :twitch.tv/tags twitch.tv/commands`, `PASS`, `NICK`, waits for `001`, then joins the streamer's channel. The `PASS` line is zeroized after writing.
  - **Refused login** (`NOTICE … Login authentication failed`): the exact token is passed to `invalidate(rejected)` and the client waits at least 30 s.
  - **Keep-alive and reconnects:** answers `PING`, pings after 5.5 min of silence and drops the connection after 15 s without an answer. It reconnects on `RECONNECT`, EOF, errors or an oversized line (8 KiB), with back-off from 1 s to 60 s; the back-off resets after a successful login.
  - **Events:** `Connected`, `Chat(ChatLine)` (only from the joined channel, with `id`, `user-id` and `tmi-sent-ts`), `Notice { msg_id }`, `Disconnected { reason, retry_in }`.
  - **`say(text, reply_to)`:** threaded replies with `@reply-parent-msg-id`. Control characters become spaces (no IRC injection), a leading `/` or `.` is removed (no chat commands), text is cut to 500 characters, and an invalid reply id is dropped.
  - The `twitch-irc` crate is not used; the reason is in the ADR-0023 §6 amendment.
- **`suit-commands::ChatService`:**
  - Chat line → `Router::handle` → reply in the `OutboundQueue` (15 per 30 s, replies expire after 30 s) → `IrcClient::say`.
  - While disconnected, replies wait in the queue until they expire. `requeue` no longer counts an unsent message against the rate window. `msg_ratelimit` makes the queue back off for one window.
  - **Quarantine notice:** sent by whisper in a separate task, so a slow Helix call never delays chat. A chat reply is sent only when the whisper surely failed (`Failed`). `Uncertain` (Helix `Unknown`) sends nothing more, so the viewer is never told twice.
  - **`HelixWhisperer`:** after a 401 (e.g. the bot has no verified phone) it stops whispering for 10 min and uses the chat fallback, instead of revalidating the token on every notice. `NoWhispers` sends every notice to chat.
  - **`ChatStatus`** (watch channel) for the UI: who the bot is connected as, the last disconnect reason, failed messages and dropped replies.

## Evidence

- `cargo test --workspace --locked`: 93 passed, 1 ignored.
  - IRC: 5 parser/formatter tests and 6 connection tests against a local server (login, chat, notice, threaded reply, PING/PONG, PART on shutdown, refused login reports the exact token, RECONNECT and drop, no token, oversized line, channel validation).
  - Chat service: 4 tests against a real database (`!canjear 2` spends once and replies in thread, even when the message is delivered twice; whisper Delivered/Failed/Uncertain; replies wait for the connection; rate-limit notice; status).
- **Mutation check:** sending the chat fallback for anything but `Delivered` makes the quarantine test fail.
- `cargo clippy --workspace --all-targets --locked -D warnings` and `cargo fmt --check` are clean.

## Review fixes (ChatGPT review of #91)

| #   | Finding                                                                   | Fix                                                                                                                                                                                           | Test                                                                               |
| --- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | A read cancelled by a send or timer in `select!` lost the start of a line | `read_line` is cancel-safe: partial bytes stay in the caller's buffer, which is cleared only when a whole line is taken; the 8 KiB limit counts buffered bytes; EOF inside a line is an error | `read_line::*` (3 tests; clearing the buffer first makes 2 fail)                   |
| 2   | Concurrent whispers could both pass the 401 pause                         | `HelixWhisperer` holds one async guard over the pause check, the Helix call and the pause update; the transport is a trait (`WhisperTransport`) so it is tested without Helix                 | `helix_whisperer::*` (releasing the guard during the call makes the 401 test fail) |
| 3   | A refusal after the welcome did not report the token                      | The login token is kept (zeroized on drop) for the session and passed to `invalidate` on any refusal                                                                                          | `a_refusal_after_the_welcome_reports_the_login_token`                              |
| 3   | Dropping every handle during the retry wait kept reconnecting             | The wait stops when the request channel closes                                                                                                                                                | `dropping_every_handle_stops_the_retries`                                          |

After the fixes: 100 workspace tests pass, 1 ignored; clippy and fmt are clean.

## Not verified

- **No live Twitch.** This environment cannot reach `irc.chat.twitch.tv`, so the real TLS handshake, login and chat were not exercised. On Windows, test with the bot account: connect, `!cartera`, `!canjear 1`, and a quarantined viewer's notice.
- **Windows target:** not built locally; the `windows-build` CI job covers it.

## Next (004c, desktop wiring)

- Open `TwitchAuth` in the desktop app (public client id and the two logins from settings), add pairing commands and IPC following ChatGPT's SQP-006 handoff, then start `IrcClient` + `ChatService` with `HelixWhisperer` when both accounts are connected, and stop them on disconnect or profile switch.
- Expose `ChatStatus` to the UI (Gemini).
