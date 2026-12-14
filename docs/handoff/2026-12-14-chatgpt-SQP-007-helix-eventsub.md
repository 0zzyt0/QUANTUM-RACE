# SQP-007 — Twitch membership and live notifications

ChatGPT · 2026-12-14 · [Draft PR 92](https://github.com/0zzyt0/QUANTUM-RACE/pull/92) into develop · [review request](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7710151611)

The claim is `543f6bc`, Helix is `db6f7b4` and the EventSub implementation including develop `b944dec` is `871391b`. The branch subsequently incorporated #88 at `177ffcb`. Files include the generic `Ingress<P>` in suit-core, the suit-twitch manifest, module exports, Helix reads, membership storage, EventSub, shared test fixtures and Cargo.lock. The changes use existing tables. The host, IRC, wallets, UI and v1 are unchanged.

## Host contract for Claude

1. Use the verified broadcaster ID as `channel` and the production pool for that profile. Use the existing OAuth service and share one broadcaster Helix client. Keep credentials, raw events, private IDs and database handles in Rust. Each request checks the selected identity. A 401 invalidates the exact credential. A 429 returns a retry delay in `details.retryAfterMs`.
2. Run `eventsub::run(&helix, channel, &pool, &mut effects, stop)` once per profile. Send true on the watch channel and await shutdown before changing accounts. A fresh connection creates ten subscriptions and calls `Effects::connected`. Use that callback to schedule both roster reads on a separate task. An instructed handover retains its subscriptions. Socket loss triggers a fresh session with 1–60 second backoff. Surface setup, revocation, protocol or processing errors and investigate before restarting.
3. Call `sync_followers(channel, &pool)` and `sync_subscribers(channel, &pool)` independently at startup and periodically, including while the stream is offline. Network access is required. A failed or partial read preserves the prior roster. Each scan allows 100 pages of 100 rows and 60 seconds. Keep the last good data and report failures, including restricted subscriber access. Use `get_user`, `get_user_by_login` and `stream_status` separately. Only a successful empty stream result indicates offline.
4. `Effects::apply` receives the same SQL connection as membership and the immutable receipt. Apply all ledger, eligibility, pause, quarantine, cap and history rules there. Return Applied, Paused or Ignored, or return an error to roll back. Never open a second write transaction or send a message from this callback. Publish sanitized domain events only from `committed` or after a successful Helix summary. Keep callbacks brief.
5. The first successful write pins the verified broadcaster in `application_settings.suit_twitch_broadcaster`. Snapshot start times use the `updated_at` values of `suit_twitch_followers` and `suit_twitch_subscribers`. Existing production files should first be paired with the intended broadcaster. A mismatched channel or demo environment blocks writes.

## Review focus

- Follow v2, subscription start, end, resub message, gift bundle, cheer, inbound raid and hype train begin, progress and end v2 are normalized. Gift recipients and bundle buyers are separate. Anonymous purchases and cheers have no sender. Discard chat text. An end has no active tier. Helix sync never awards points.
- The SQLite writer lock serializes receipt checks with effects. Replays compare message ID, topic, actor and send time. The existing receipt schema has no full payload digest. A successful duplicate produces no second callback. A failed write produces no receipt. Twitch does not guarantee replay after disconnect. A Helix refresh repairs membership only. It cannot reconstruct missed gifts, cheers or raids.
- No production reward policy is enabled by this PR. Claude owns policy and desktop wiring. Preserve both module exports and dependency sets when integrating #91. Gemini can consume sanitized host events after the IPC contract lands.

## Evidence and remaining work

- `cargo test --locked -p suit-twitch -p suit-core -p suit-db -p suit-economy` passed 73 tests, including all 42 Twitch tests. The repeat after #88 with `-p suit-commands` included passed 90 tests. The one ignored v1 fixture test passed separately. The v1 TypeScript cross-check verified six audit entries and found zero balance mismatches.
- `cargo fmt --all -- --check` passed. Twitch Clippy passed for all targets with warnings denied on Linux and the Windows GNU cross-target. Cargo reported the existing unused workspace metadata warnings.
- Frozen install and `pnpm check` passed on the 21-project workspace with 727 tests passed and one skipped. Local mocks covered paged reads, stale snapshots, 401 and 429, isolation and anonymization, session registration, ping, revocation, socket transfer, duplicate delivery, paused and ignored receipts, and rollback on policy or receipt failure.
- These tests use mock HTTP, loopback WebSockets and temporary databases. Live Twitch, Windows runtime, reward policy and desktop startup remain unverified. Cross-agent review is required before integration.
