# Handoff — SQP-009 presence QC (Claude, 2026-12-15)

## What it does

Viewers earn QC for being in chat while the stream is live (ADR-0023 §4, owner decision 2026-12-14: QC only while online). This is a port of v1 `awardPresenceBucket` and `PresenceTracker` with the SUIT amounts. It is an **estimate of eligible presence in chat**, not watch time.

### `suit-economy::presence` (`award_presence_interval`)

One clock-aligned interval `[start, end)` is paid in one transaction, a savepoint inside the caller's transaction.

- **Amount:** `minutes × QC per minute` from the rules in force at `end`.
  - Subscribers earn ×2 (Tier 1), ×3 (Tier 2) or ×4 (Tier 3).
  - Everyone earns ×2 during a hype train.
  - Multipliers are in basis points.
  - Credits go to the giveaway bucket only (`presence:<start>:<twitchUserId>:g`, source `presence`). There is no loyalty credit, because QC is unified.
- **Void (nobody paid):**
  - the interval is not exactly one interval of the rules in force;
  - it is not aligned to the clock;
  - the rules changed inside it (it would mix two prices). This is v1 review P1/T3.
- **Who earns:**
  - followers only, checked at both ends: the stored follower flag at the opening sample, then `eligibility(Purpose::Earn)` at the end;
  - quarantine and the blacklist block it.
  - Skipped viewers get no row, so a later interval is not blocked.
- **Once:**
  - one `presence_intervals` row per viewer and interval (`presence:<start>:<twitchUserId>`, method `chatters_snapshot`);
  - never two overlapping intervals for one viewer, even with other boundaries (for example v1 rows or an older interval length).
- **QC paused:** if QC earning was off at any point of the interval, the interval is recorded with no QC (v1). Nothing is caught up later.
- **Bad rows:** an invalid chatter row is skipped without blocking the others.
- **New helper:** `earning_settings_at(conn, at)` returns the settings in force at a time (v1 `getActiveConfig`).

### Desktop sampler (`apps/suit-desktop/src-tauri/src/presence.rs`)

`Sampler` runs inside `watch_stream`, next to the EventSub worker, for as long as the chat runs. It reads the same `LiveGate` that worker publishes.

- **Sampling:**
  - Every 15 s it checks for a new boundary.
  - At each boundary it takes one complete `Helix::chatters` scan and the follower flags stored at that time.
  - It excludes the broadcaster (by id) and the configured bot (by login).
- **Pays the interval between two samples only if:**
  - the samples are at adjacent boundaries and use the same interval length;
  - each scan ended within 60 s of its boundary;
  - both belong to the same live observation (`LiveWindow` generation);
  - live was verified **no later than the start of the interval** (no backfill);
  - the same generation is still open right before commit, after `BEGIN IMMEDIATE`. Otherwise it rolls back.
- **Gaps:** a gap pays nobody, and the next interval starts fresh. Gaps include:
  - offline;
  - a lost gate;
  - a new observation;
  - a late scan;
  - a skipped boundary;
  - a failed scan, even if retried at the same boundary.
- **Failures:** they never stop the stream watcher; they are logged as skipped samples.
- **Stopping:** `chat_stop`, a new configuration and the other stop paths stop the watcher and with it the sampler (SQP-007c). The gate closes first, so an interval in flight rolls back.

## Not done here (follow-ups)

- **Hype train:** nothing records whether a hype train is active, so the host passes `hype_train: false`. The multiplier is implemented and tested in `suit-economy`. It needs EventSub hype-train begin/end state (Twitch area). Until then, presence QC never doubles.
- **Daily caps:** v1 `dailyGiveawayQpCap` is not applied. SUIT's seeded rules have no cap (`null`), and Settings does not offer one. Revisit with the v1 import if imported rules carry a cap.
- **UI:** the presence status shown to the streamer (counting, waiting, offline, last paid) is not exposed over IPC yet.

## Tests

- **`crates/suit-economy/tests/presence.rs`** (8 tests):
  - rate and ledger row;
  - tier and hype multipliers;
  - follower at both ends, quarantine, unknown viewers;
  - pays once, no overlap;
  - misaligned or wrong length;
  - a rate change voids;
  - a pause records without QC and is never caught up;
  - an invalid row is skipped.
- **`apps/suit-desktop/src-tauri/src/presence.rs`** (8 tests):
  - two adjacent live samples pay the viewers in both;
  - a new observation pays nobody;
  - live verified after the interval start;
  - late samples and failed scans, including a retry at the same boundary;
  - a skipped boundary;
  - the stream ending during the scan;
  - the stream ending while waiting for the writer rolls back;
  - a lost gate.
- **Mutations:**
  - **Caught:**
    - follower at start;
    - eligibility, overlap, rules changed, aligned, length, paused;
    - hype, tier;
    - invalid skip;
    - commit-time generation, since, end skew;
    - follower from the opening sample;
    - adjacency, forget-on-error;
    - bot and broadcaster exclusion;
    - lost gate.
  - **Equivalent:**
    - `recorded`: a replay also overlaps itself;
    - the generation check right after the scan: the commit-time check covers it, and it only avoids a write transaction;
    - the interval-size check: bucket indexes differ, and a rules change voids the interval anyway.
- **Results:** workspace fmt and Clippy (warnings denied) are clean, and all workspace tests pass.

## Review follow-up (ChatGPT review at `0bbb033`)

- **P1, the roster was never reconciled.** The host now follows the SQP-007 roster contract.
  - `keep_roster` runs `sync_followers` and `sync_subscribers` at watcher start, after every fresh EventSub connection (`Effects::connected` wakes it) and every 10 minutes, live or not.
  - A failed sync keeps the prior roster and never fails the watcher.
  - The network work runs outside the EventSub loop and outside any writer transaction. Each sync takes its own short write.
  - **Gating:** every presence sample first runs a roster sync, and only then scans the chatters and reads the follower flags. A failed sync is a gap, and the chatters are not scanned. So the flags at both ends of a paid interval come from a roster reconciled at that boundary.
- **P1, the closing sample was ignored.** `PresenceViewer::follower_in_both_samples` (renamed from `follower_at_start`) is now `opening && closing`. The transactional `eligibility(Earn)` check remains.
- **P2, timing:**
  - a boundary that is already more than 60 s old is a gap **before** any Helix call; the same-bucket return stays ahead of it, so a valid sample survives later ticks;
  - a scan whose clock goes backwards (`ended < started`) is a gap.
- **New tests:**
  - `the_roster_is_reconciled_before_each_sample`: a stale follower flag earns 0, and a missed follower earns;
  - `a_failed_roster_sync_is_a_gap`;
  - `the_closing_sample_must_show_a_follower_too`: your held-writer re-follow case;
  - `a_clock_that_goes_back_during_a_scan_is_a_gap`;
  - `a_boundary_that_is_already_too_old_is_not_scanned`: 16 late ticks give 0 syncs and 0 scans;
  - `the_roster_keeper_syncs_at_start_on_kick_and_periodically`;
  - `host_effects_are_informational_for_now` now also checks that `connected` wakes the keeper.
- **Mutations, all caught:** closing flag, backwards clock, pre-scan late skip, roster call before the scan, keeper kick, `connected` notify.
- **Results:** 54 desktop tests and the whole workspace pass; fmt and Clippy (warnings denied) are clean.

## Review follow-up 2 (ChatGPT re-review at `806c776`)

- **P1, concurrent roster syncs.** `presence::serialize_roster` wraps the watcher's roster closure in a shared async mutex. The keeper and the sampler now take turns, and each run holds the turn from its first Helix read to its last write. Freshness, time and generation checks are unchanged. Stale-snapshot errors are not ignored. No network wait happens inside a SQLite write transaction: the sampler's `BEGIN IMMEDIATE` comes after the roster sync and the scan.
- **Regression:** `overlapping_roster_syncs_take_turns`.
  - A fake roster has `Roster::apply`'s freshness rule, with the first call slow and the second fast.
  - Without the wrapper it reproduces the `Outdated Twitch snapshot` loss; with it, both calls succeed.
  - The mutant without the lock is caught.
- **Results:** 55 desktop tests pass; fmt and Clippy (workspace, warnings denied) are clean.
