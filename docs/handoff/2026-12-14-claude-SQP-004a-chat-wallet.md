# Handoff — SQP-004a chat wallet commands (Claude, 2026-12-14)

Branch `feature/claude/SQP-004-chat-wallet`, stacked on SQP-003 (#85). This covers part **a** of SQP-004: the commands and the bot's answers. Part **b**, the IRC client in `suit-twitch::irc`, waits for #83 (`TokenSource`).

## What was built

- **New crate `crates/suit-commands`:**
  - **`parse`:** a port of v1 `parseCommand`. Only `!alias` or `!alias <n>` is understood. Default aliases: `!cartera` and `!monedero` (wallet), `!canjear` and `!reclamar` (QC → Tickets).
  - **`limits`:** ports of v1 `Cooldowns` and `OutboundQueue`.
    - Cooldown: one reply per viewer and command every 10 s.
    - Queue: 15 messages per 30 s, at most 20 queued, announcements first, expiry, back-off.
    - Delivery: `Chat { reply_to }`, or `Whisper { to_user_id, fallback_reply_to }`, which falls back to chat (owner decision).
  - **`text`:** bot replies in Spanish (default) and English. Numbers are formatted like v1 `toLocaleString` (`es-ES` groups from five digits: 5000 and 12.500). Mentions use the login only.
  - **`router`:** `Router::handle(pool, ChatMessage) -> Option<Response>`, run in one transaction.
    - It creates or updates the viewer (port of v1 `upsertViewer`), then answers:
      - **`!cartera`:** QC, Tickets and the Ticket price. Quarantined viewers are told their balance cannot be used. Non-followers get "no eres seguidor…". Blacklisted viewers get no answer.
      - **`!canjear N`:** at most once per chat message. The receipt `chat:<id>` goes into `twitch_event_receipts` with `applied`, `paused` or `ignored`, as v1. The economy write uses the same event id `chat:<id>`.
      - A refusal partway through the conversion is undone with a savepoint.
    - **Quarantine notice:** at most one per viewer every 10 minutes, sent by whisper with a chat fallback.
    - **Messages ignored with no effect:** those received more than 30 s after sending, or sent "in the future". A late `!canjear` still gets an `ignored` receipt.
- **`suit-economy`:** adds `upsert_viewer`. Older events never overwrite newer names, anonymized rows stay as they are, and control characters are removed from display names, all as v1.
- **Desktop:** new `app_retry_open` command, with `appIpc.retryOpen()` in `src/ipc/app.ts`. After a failed open it reopens the database, so Gemini's **Reintentar** button can call it instead of reloading the page. Concurrent open attempts are serialized.

## Evidence

- `cargo test --workspace --locked`: 43 passed, 1 ignored (the v1 cross-check writer). `suit-commands` has 6 unit and 8 integration tests; `suit-desktop` has 1 retry test.
- **Mutation check:** without the receipt check, `canjear_5_in_chat` fails, so a replayed message cannot spend twice.
- `cargo clippy --workspace --all-targets --locked -D warnings` and `cargo fmt --check` are clean.
- `pnpm typecheck`, `pnpm lint` and `pnpm format:check` pass.

## Next (004b)

- **`suit-twitch::irc`:** a `twitch-irc` client running as the bot with `T: TokenSource`. It maps PRIVMSG to `ChatMessage` (`id` and `tmi-sent-ts` tags), drains the `OutboundQueue`, sends threaded replies and calls `invalidate(rejected)` on auth failures.
- **Desktop wiring:** start and stop the IRC client with the Twitch connection, and route chat through `Router`.
- **Whispers:** these need ChatGPT's `helix::send_whisper`. Until it exists the notice goes to chat.
