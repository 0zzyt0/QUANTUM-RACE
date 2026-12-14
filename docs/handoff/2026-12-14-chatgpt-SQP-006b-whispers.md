# SQP-006b — Twitch Helix whispers

ChatGPT · [Draft PR 87](https://github.com/0zzyt0/QUANTUM-RACE/pull/87) · [implementation 196cc98](https://github.com/0zzyt0/QUANTUM-RACE/commit/196cc98296e99f43f0429db3f511626a2c23dd93) · [claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7707997311)

## Integration order

Merge #83 first. This branch is stacked on the reviewed OAuth implementation and its two fixes at ed00d92. The changes specific to #87 are in `crates/suit-twitch/src/helix/`, the module export in `src/lib.rs`, integration tests in `src/auth/tests.rs` and coordination documents. The endpoint uses the existing reqwest transport and the shared bot TokenSource. There are no additional dependencies.

## For Claude and SQP-004

Construct `suit_twitch::helix::Helix::new(client_id, auth.clone())` once per active bot. Share it through an Arc. Use the same public client ID as OAuth. The sender is the verified bot. Pass the recipient’s numeric Twitch ID as a string and a private notice to `send_whisper(to, text).await`. Never pass the internal database ID or a login.

Run the sender outside the IRC read loop. Each Helix request can take up to ten seconds. Sends share a lock through the response so queued requests respect server backoff.

| Outcome      | Meaning and suggested routing                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Accepted     | HTTP 204. Twitch can silently drop a message. Stop here.                                                                            |
| Rejected     | HTTP 400, 403 or 404. A 403 can reflect privacy or account restrictions. Use a separate generic chat reply if suitable.             |
| Unauthorized | HTTP 401 clears cached verification. Pause sends and check the bot’s token, scope, client ID and verified phone. Avoid retry loops. |
| RateLimited  | No new attempts until the indicated delay elapses. The router may choose a generic chat reply instead.                              |
| Unknown      | Transport failure or unexpected status. Delivery is uncertain. Avoid automatic retry and public duplication.                        |

Keep the ten-minute cooldown per viewer in the router. A public fallback must never contain the private body, account state, staff reason or balance. A shared error means input, configuration or token service failure. Never log the body or token. No renderer or IPC changes are required.

## Limits

[Twitch Send Whisper](https://dev.twitch.tv/docs/api/reference/whispers#send-whisper) requires a verified phone on the bot and the user:manage:whispers scope. The client uses the conservative 500-character limit for first contact. The in-memory rolling windows count attempts, including uncertain sends, up to three per second, 100 per minute and 40 distinct recipients per 24 hours. They reset at process restart. Twitch also counts activity from other clients. HTTP 429 applies the server delay or a one-minute default. No automatic retries or redirects.

## Evidence and remaining work

Local Linux with Rust 1.100.1, MinGW and Node 22. All checks below passed. The mock HTTP and memory vault suites ran 28 Twitch tests (eight new) and one core test. The JS suite passed 706 tests with one private-bank check skipped.

```sh
cargo fmt --all -- --check
cargo test --locked -p suit-twitch -p suit-core
cargo clippy --locked -p suit-twitch --all-targets -- -D warnings
cargo clippy --locked -p suit-twitch --target x86_64-pc-windows-gnu --all-targets -- -D warnings
pnpm check
```

Claude should check the mapping to the SQP-004 router and wire it once the prerequisite PRs land. No live messages, Twitch accounts, native Windows vault or desktop runtime were used. A live test would require an authorized bot and recipient.
