# Handoff — SQP-072 SUIT diagnostic log

- **Agent:** Claude · 2026-12-23 Europe/Madrid
- **Assignment:** [Muse, #81 8004122312](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8004122312) (Owner request after the persistent OFFLINE in the live test) · [TAKE 8004395950](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8004395950)
- **Branch:** `feature/claude/SQP-072-diagnostic-log` off `develop` `e8d5ff4`

## Why

Before this change SUIT installed **no `tracing` subscriber**: every `tracing::warn!/error!` in the app (watcher, Helix, Discord, overlay, game loops) went nowhere. That is part of why today's OFFLINE left no trace.

## What

### `crates/suit-diag` (new, no new third-party dependencies)

- A `tracing::Subscriber` that writes one line per event:
  `2026-12-23T19:40:01.123+01:00 INFO  suit::live | live gate OPEN (stream verified live) generation=3 since=…`
  Europe/Madrid local time with its offset (EU summer-time rule, integer-only), level, target, message, `key=value` fields.
- Kept: targets starting with `suit` from `INFO` up; everything else (dependencies) from `WARN` up.
- **Never blocks:** events go through a bounded queue (8 192 lines) to one writer thread that batches and flushes; a full queue drops the line, counts it and writes a `diagnostic queue full: N line(s) dropped` marker.
- **Rotation/retention:** 2 MiB per file, 10 files (≈ 20 MiB max), oldest deleted; a new session keeps appending to the newest file while it has room.
- **Secret-free:** fields whose name contains `token/secret/password/authorization/cookie/webhook/credential/api_key/overlay_key/…` or `key`/`*_key` are written as `[REDACTED]`; inside any text `oauth:…`, `Bearer …`, `OAuth …`, Discord webhook URLs, `access_token=`/`client_secret=`/`code=`/`"refresh_token":"…"` and bare Twitch-shaped tokens are masked. Twitch user ids (`user_id`, `twitch_id`, `broadcaster_id`, …) become stable `v_xxxxxxxxxx` pseudonyms with a per-install salt (`logs/pseudonym-salt`, never exported), because AGENTS.md forbids publishing Twitch ids and the export may go to a public issue.
- Panic hook: logs the panic (location, thread, message) and flushes before the default hook.
- Export: header (version, environment, OS, time) + all retained files oldest first, written via a temp file and renamed.

### Desktop (`src-tauri`)

- `diag.rs`: installed first in `setup` (`<data_dir>/logs`, shared by DEMO/PRODUCCIÓN; each session line says which profile); session start (version, environment, profile, OS) and end (flush on exit).
- **Live/offline:** a watcher task reads `TwitchHub::live_now()` every second and logs `live gate OPEN/CLOSED` with the generation, and diffs `twitch.status()` every 3 s (`Twitch status changed changes="chat.state: … → …; live: false → true"`). It does **not** touch `twitch.rs` or `suit-twitch`: once Gemini's SQP-071 (#168) lands, its new `stream.state / eventsub / failedTopics / error / rosterError` fields show up in these diffs automatically, and its `tracing::warn!`s are captured.
- **Games/giveaways:** each host loop reports its view to a phase tracker that logs only changes of id/phase/end reason/entrant count (coin, quiz, mining, datahack, race, giveaway — giveaway entries show as entrant count changes, winner by display name).
- **Alerts:** every alert published to the OBS page (kind, display name, amount, tier, rehearsal flag).
- **Discord:** announcement and test outcomes (kind, delivered/simulated, HTTP status) — never the URL.
- **IPC:** `diag_get_status`, `diag_export` (main window only; native save dialog on Windows, `<data_dir>/exports/<profile>/` elsewhere), `diag_report_ui` (validated kind, bounded text, 60 reports/min).

### Shared crates

- `suit-economy`: every `write_audit` is mirrored to `suit::audit` (action, actor, target; Twitch ids in the payload hidden) — this covers manual adjustments, wallet (Ticket) movements with resulting balance, earning switches, rule changes, blacklist, game and giveaway audits. Every QC ledger row is logged in `record_qc` (viewer row, bucket, amount, resulting balance, source, reason, actor, event id).
- `suit-commands`: IRC connect/disconnect (reason) and notices; each `!command` with its outcome (answered + reply text / no reply / error code) and the receipt (`event_type`, `applied|paused|ignored`); a chat activity summary every 5 minutes (messages, commands, failures, live) — directly answers "is chat being counted?".
- `suit-overlay`: OBS source connected/disconnected per view (page count) and refusals with the reason (wrong origin, wrong key, unknown view, scope, too many pages) — never the key.

### Renderer

- `ipc/core.ts` (Claude): `invoke` wrapper reports every failed IPC call (command, code, message — never the arguments) and rethrows.
- `ipc/diag.ts` (new): typed IPC + `installUiErrorCapture` for `error` / `unhandledrejection`, installed in `main.tsx`.
- Settings → **LOG-09 «Log de diagnóstico»** (`DiagnosticLogPanel.tsx`): status (size/max/files, lines, drops) and **Exportar log**. New keys only under `diagLog` in `locales/{es,en}.json`.

## Tests (local, this branch)

- `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`: clean.
- `cargo test --workspace`: all green; new: 17 in `suit-diag` (redaction, pseudonyms, Madrid time/DST, quoting/truncation, rotation + retention, reopen, queue-full gap, end-to-end subscriber filtering/redaction, export header/order/no salt) and 3 in `src-tauri/diag.rs` (status diff, phase tracker, UI report validation).
- `pnpm check`: 105 files, 934 passed / 1 skipped; new `tests/unit/suit-desktop-diag.test.ts` (4: pass-through, failure report without args, no self-report loop, UI error capture).
- Not tested in a real stream or on Windows by hand.

## What the Owner should test

1. Start SUIT (PRODUCCIÓN), go live, start chat. Settings → LOG-09 shows **REGISTRANDO** and lines growing.
2. Type a few commands in chat, open/cancel a minigame, fire an alert rehearsal, send a Discord test.
3. **Exportar log** → save the file → open it: session start, `live gate …`, `Twitch status changed …`, `chat command …`, `chat activity …`, `game phase …`, `alert fired`, `Discord …`. Check there is no token, client secret, webhook URL or overlay key, and Twitch ids appear as `v_…`.
4. Attach the file when reporting a fault (it contains viewer logins/display names; prefer sending it privately rather than in a public issue).

## Limitations / follow-ups

- Per-Helix-check results, EventSub topic failures and the `can_open` veto are logged by Gemini's SQP-071 code once it lands (its warnings are captured), plus the status diffs above. If more detail is wanted (`source=helix|eventsub` per check), a small follow-up in `suit-twitch` after #168 merges.
- Movements are logged inside their transaction; a later rollback shows as the caller's error line right after.
- Logins and display names are kept (they are public on Twitch); Twitch user ids are not.

## Sync after #168 (SQP-071)

- Merged `develop d36368d` (with #168) into the branch: no conflicts.
- Now that #168 is in, `suit-twitch` logs to `suit::live`: every Helix check result (live with stream id/start/viewers, offline, or failed with code/details), each grace strike while live (gate kept open), the EventSub `stream.offline` notice (deferred or not), the `can_open` veto with its confirmation count, and every watcher state change. `twitch.rs` logs stale watcher reports it drops. Gemini's existing warnings (failed topics, EventSub unavailable, verification errors, roster sync) are captured as before.
- Local: `cargo test --workspace` 516 passed, clippy/fmt clean; `pnpm check` 935 passed / 1 skipped.
