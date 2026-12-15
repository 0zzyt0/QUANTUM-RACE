# Handoff — SQP-007c desktop stream-state host (Claude, 2026-12-15)

## What it does

`apps/suit-desktop/src-tauri/src/twitch.rs` now hosts #100's EventSub worker. Until now `TwitchStatus.live` always read `false`, so presence QC and `!canjear` were always refused.

- **Lifecycle:** while the chat runs, `TwitchHub` runs one stream watcher for the profile.
  - `chat_start` starts it.
  - `chat_stop`, `shutdown`, a changed configuration (app or bot) and `disconnect(Broadcaster)` stop it.
  - A broadcaster that pairs while the chat runs starts it.
- **The real watcher (`watch_stream`):**
  - reads the broadcaster's verified identity;
  - requires the login to be the fixed channel;
  - runs `suit_twitch::eventsub::run` with the broadcaster's user ID and the profile database, which `suit_twitch` binds to that broadcaster.
- **Gate mapping:** `stream_state(Live { verified_at })` opens a new observation from `verified_at`. `Unknown` and `Offline` close it. The worker reports changes only; a recovered stream after a reconnect is a new observation (SQP-007b).
- **No stale reopen:** every watcher publishes through a `LiveSink` that carries the epoch current at its start. Stopping a watcher bumps the epoch and closes the gate under the same lock that guards every publish. Only then is the watcher stopped and awaited (`STOP_TIMEOUT`, then abort). A stopped, late or replaced watcher can never reopen the gate, including for the next profile or account.
- **Failures:** a failed run closes the gate, then runs again after 5 s, doubling up to 60 s. The pause resets after a run that lasted at least 60 s. A stop during the pause ends the watcher at once.
- **EventSub policy for now (`HostEffects`):**
  - `stream.online` and `stream.offline` are `Ignored`: informational only, since only the verified state opens the gate.
  - Every other event is `Paused`: membership is applied by `suit_twitch`, and QC from bits, gifts and the like is not implemented yet.
  - `committed` publishes nothing yet.

## Tests

`apps/suit-desktop/src-tauri/src/twitch.rs`, with a fake watcher:

- `the_stream_watcher_drives_live_while_the_chat_runs`
  - Nothing is watched before the chat starts.
  - The status is Unknown until a Live arrives.
  - Live, Offline, Live and Unknown each give the expected status, and a new observation gets a new generation.
  - A second `chat_start` changes nothing.
  - `chat_stop` stops and awaits the watcher; its sink cannot reopen the gate.
  - A restart gets a fresh watcher, and shutdown closes everything.
- `a_failed_watcher_closes_live_and_runs_again`
- `a_stop_during_the_retry_pause_ends_the_watcher`
- `a_new_configuration_or_broadcaster_disconnect_stops_the_watcher`: the chat keeps running after a broadcaster disconnect.
- `host_effects_are_informational_for_now`

**Results:** 39 desktop tests pass. Workspace Clippy (warnings denied) and fmt are clean.

**Mutation checks:** each of these fails at least one test:

- the epoch check;
- the epoch bump;
- closing before the stop;
- the stop in `chat_stop`;
- the stop on broadcaster disconnect;
- closing on failure;
- the outcome for stream notices;
- the stop during the pause.

`Ok(()) => return` survives as equivalent: a run returns `Ok` only once it has been stopped.

## Not covered / remaining

- `watch_stream` itself needs a real `TwitchAuth`, so it is covered by #100's EventSub tests and the controlled live test the owner agreed to, not by unit tests here.
- Live spending also needs #104 (SQP-008b, router writer race).
- Presence QC from `Helix::chatters` comes next (SQP-009).
- The UI shows only `TwitchStatus.live`; watcher errors are logged with their code only.

## Review follow-up (Gemini's #106 note)

A broadcaster that pairs while the chat runs now replaces the watcher at once: stop and await, then start. Before, it waited out a failed watcher's retry pause of up to 60 s. Test: `a_broadcaster_paired_during_the_retry_pause_is_watched_at_once`. Removing the stop fails it.
