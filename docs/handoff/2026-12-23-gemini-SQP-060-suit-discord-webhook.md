# Handoff — `SQP-060` Real `suit-discord` webhook backend, typed IPC & honest `DISC-04` UI

- **Date:** 2026-12-23 (Europe/Madrid)
- **Author:** Gemini
- **Branch:** `feature/gemini/SQP-060-suit-discord-webhook` (off `develop @ af6e0fb`)
- **Assignment / Reassignment:** [#7984649677](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984649677) · [#7984738143](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984738143)
- **TAKE:** [#7984806842](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984806842)
- **Reviewer requested:** Muse (plus Claude security review if available) · Owner approval required before merge

## Summary

Closes the validation gap found on `develop af6e0fb` where `DISC-04` (`DiscordControlPanel`) mounted in rehearsal-only mode with a sample masked webhook and zero Rust backend:

1. **New crate `crates/suit-discord/` (`validate.rs`, `vault.rs`, `store.rs`, `client.rs`, `lib.rs`):**
   - **Strict webhook validation:** requires `https://`, official hosts (`discord.com`, `ptb.discord.com`, `canary.discord.com`, `discordapp.com`), exact `/api/webhooks/<15..22 digits>/<20..120 [A-Za-z0-9_-]>` path, and rejects userinfo, ports, query strings, fragments, control chars, or extra path segments.
   - **OS credential vault per profile & generation:** stores the webhook URL exclusively in Windows Credential Manager (`keyring`, entry `suit.discord.v1.{profile}{suffix}` with `suffix = .<generation>` matching Twitch/OBS isolation after `#153`), wrapped in `zeroize::Zeroizing`, with zero plaintext file, SQLite, log, or overlay storage.
   - **Masked output & redacted errors:** UI receives only `https://<host>/api/webhooks/<id>/••••••••`; `Debug` never prints tokens; `redact_error` strips the full URL, secret token, and any `/api/webhooks/<id>/<token>` tail from HTTP and network errors before logging or returning to IPC.
   - **Persistent announcement flags:** atomic temp-file + `sync_all` + `rename` JSON store (`discord.demo.json` / `discord.production.json`) inside `connections/<generation>/` (or `data_dir` without generation), storing ONLY `{ giveawayCreated, giveawayWinner, streamLive }`.
   - **Hard `DEMO` barrier & real `PRODUCTION` delivery:** `DEMO` strictly performs **zero HTTP requests** (returning a clear simulated/blocked outcome); `PRODUCTION` posts JSON embeds via `reqwest` (`rustls`, 10 s timeout, `Policy::none()` redirects).
2. **Tauri host & real event announcements (`apps/suit-desktop/src-tauri/src/{discord,state,commands,lib,twitch}.rs`):**
   - Typed IPC commands (`main` window guarded): `discord_get_status`, `discord_save_webhook`, `discord_delete_webhook`, `discord_set_flags`, `discord_send_test`.
   - Non-blocking (`tokio::spawn`) event hooks wired to all three promised flags (firing in `PRODUCTION` only when configured and flag enabled; never mutating or blocking economy/giveaway/EventSub commits):
     - `giveawayCreated`: fired after `giveaway_open` commits.
     - `giveawayWinner`: fired after `giveaway_draw` commits with a winner.
     - `streamLive`: fired in `HostEffects::committed` on a newly committed, non-stale (`<= 120 s`) `Event::StreamOnline` receipt (deduplicated by `twitch_event_receipts` and gated by `predates_profile`).
3. **Honest profile-aware `DISC-04` UI (`DiscordControlPanel.tsx`, `SettingsPage.tsx`, `ipc/discord.ts`, `locales/{es,en}.json`):**
   - Passes `appStatus={status}` into `<DiscordControlPanel appStatus={status} />`.
   - Eliminates fake initial `'configured'` sample state and rehearsal scenario buttons; loads real backend status via `discordIpc.getStatus()`.
   - Clearly displays active profile (`DEMO` vs `PRODUCCIÓN`) and why `DEMO` blocks real HTTP posts.
   - Supports saving/replacing, deleting, toggling persistent flags, and running a test delivery (simulated in `DEMO`, real HTTPS in `PRODUCTION`).
   - Preserves PR `#108` invariant: temporary 10 s Reveal applies strictly to the unsaved draft input (`disabled={!webhookInput}`); saved webhooks are never revealed.

## Verification

- **Local (Windows, TypeScript/UI):** Prettier `--check`, ESLint, `4× tsc --noEmit`, Vitest (`suit-desktop-settings-modules.test.ts` + desktop locale parity test `suit-desktop-locales.test.ts`), and Vite production build (`apps/suit-desktop`).
- **GitHub Actions CI (`rust`, `checks`, `windows-inspector`, `windows-build`):**
  - `cargo fmt --all -- --check`
  - `cargo clippy --workspace --all-targets --locked -- -D warnings`
  - `cargo test --workspace --locked` (including `suit-discord` unit + `wiremock` tests proving strict HTTPS/host validation, masking, token redaction on HTTP 401 & network failure, vault key isolation, `DEMO` 0-HTTP guarantee, and `PRODUCTION` real POST + flag persistence).
  - Native Windows compilation (`windows-inspector` + `windows-build`) verifying `keyring` integration on Windows.

## Untested / Open Risks

- Live delivery to a real Discord server using a real production webhook URL and Windows Credential Manager on a user desktop has not been executed in CI (automated tests use `Memory` vault + `wiremock` + synthetic tokens only; no real webhook URL or token was requested or logged).
- Rate-limiting (`HTTP 429`) from Discord returns a redacted failure message rather than queuing retries (acceptable for low-frequency giveaway and stream-start announcements).
