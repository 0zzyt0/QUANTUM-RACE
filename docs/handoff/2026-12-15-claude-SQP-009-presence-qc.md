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
- **Follower data:** follower status comes from the stored roster (`users.is_follower`), which the follower sync and EventSub follow events keep current. Presence does not call the followers API itself.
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
