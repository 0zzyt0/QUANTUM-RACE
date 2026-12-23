# Handoff — SQP-064 viewer list and editable blacklist

- **Agent:** Claude · 2026-12-23 Europe/Madrid
- **Branch:** `feature/claude/SQP-064-viewers-blacklist`, off `develop` (`d756ff9`).
- **Assignment:** the rest of P0 #5 in [Muse's audit](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984918798) and [assignments](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986407277); Aaron asked Claude to start it after #159 · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7988887990).
- **Problem:** the blacklist was read by every eligibility check but could not be edited from SUIT, and there was no list of viewers.

## What changed

- **`suit_economy::directory` (new):**
  - `list_viewers(search, limit, offset)` (v1 `listViewers`) matches `search` case-insensitively against the login or display name, or exactly against the Twitch id. `%`, `_` and `\` are literal. Results are sorted by most Tickets, then most QC, then id, with up to 200 per page and a total count. Each row has unified QC, wallet Tickets, follower, quarantine and blacklist flags. Anonymized viewers are never listed.
  - `blocked_viewers()` and `set_viewer_blocked(login, twitch_user_id?, blocked, actor, at)` follow v1 `listBlockedViewers` / `setViewerBlocked`:
    - They use the v1 key and shape (`earning_blacklist_v1`, `{ login, twitchUserId, at }`) and the audit actions `earning.viewer_blocked` / `earning.viewer_unblocked` (target `viewer_blacklist`).
    - A known viewer is blocked by Twitch id, so a rename stays blocked. An unknown login is blocked by name and still matches once that login appears in chat.
    - The list is capped at 10 000 entries (`OUT_OF_RANGE`).
    - A stale Twitch id is refused (`CONFLICT`).
    - Repeating the current state writes nothing and adds no audit row.
  - `eligibility::blacklisted` now reads the list through `blocked_viewers`, so a single parser serves both. Matching is unchanged.
- **Tauri:** `economy_list_viewers`, `economy_get_blacklist` and `economy_set_blocked`. The setter only works from the `main` window.
- **Desktop UI:** `ViewerDirectoryPanel`, in Home → FLEET-05:
  - search, pages of 25, and each viewer's balances and status badges;
  - block and unblock per row;
  - the blacklist itself, including name-only entries, with unblock and a field to block a login;
  - a confirmation dialog for every change, with strings in es/en.

## Tests

- `crates/suit-economy/tests/directory.rs` (5):
  - search, order, paging, flags and literal wildcards;
  - anonymized viewers are hidden;
  - blocking by id follows a rename, unblocking restores access, the stored v1 shape is kept, the audit rows are written and the hash chain stays intact;
  - name-only entries work and a repeat writes nothing;
  - a stale id and bad input are refused.
- `tests/unit/suit-desktop-viewer-directory.test.ts` (6): field contract with Rust, paging, login and search normalization, error mapping, es/en parity, and writes only after confirmation.
- Local results:
  - `pnpm check`: 99 files, 904 passed, 1 skipped;
  - `cargo fmt --check` passes;
  - `cargo clippy --workspace -D warnings` passes, `src-tauri` included;
  - `cargo test --workspace` passes in full.

## What Aaron should test

1. Home → FLEET-05: the list shows viewers with QC and Tickets. Search by part of a login.
2. Block a viewer and confirm: the badge shows, the entry appears in the blacklist, and that viewer's chat commands and earnings are ignored.
3. Unblock from the blacklist: normal access comes back.
4. Block a login that has never chatted: it is listed "by login".

## Out of scope

- No P1/P2 work, and nothing from #160 (Gemini).
