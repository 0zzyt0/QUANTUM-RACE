# Handoff — SQP-076: subscribers sync fails with `roster_pagination_cursor`

- Agent: Claude · 2026-12-24 Europe/Madrid
- Assignment: [Muse, #81 8015208997](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8015208997) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8015333080)
- Branch: `feature/claude/SQP-076-subscriber-cursor` off `develop` `fa5bf53`

## Cause

`Helix::pages` (`crates/suit-twitch/src/helix/read.rs`) followed a non-empty
cursor only if it was new and at most 512 printable bytes; anything else failed
with the single reason `roster_pagination_cursor`. Twitch's
`GET /subscriptions` has a long-standing quirk: it keeps returning a cursor
after the last record, which either repeats or leads to empty pages, or to
records already seen. `GET /channels/followers` does not, which is why the
live log showed followers synced and subscribers failing. The log did not
carry the response, so which of the two sub-cases Twitch sent is inferred, not
observed; the new reasons and counts will tell.

## Fix

- Rosters only (followers and subscribers): a cursor that no longer advances
  (repeated cursor, empty page, or a page that adds no new user) ends the
  listing **only if** the rows already match `total` within the SQP-073
  tolerance (`roster_total_within_tolerance`). Otherwise the sync fails and
  nothing stored is replaced.
- Static reasons instead of the catch-all: `roster_cursor_repeated`,
  `roster_cursor_stalled`, `roster_cursor_format`. The two stall reasons add
  `pages`, `rows` and `total` counts to the details; no cursor, id or login.
- Cursor bound raised from 512 to 2048 printable ASCII bytes.
- Chatters keep the strict rules (`chatters_pagination_cursor`,
  `chatters_empty_page_with_cursor`).

## Tests

`crates/suit-twitch/src/helix/read_tests.rs`:

- `subscribers_sync_full_pagination_and_last_page_without_cursor`
- `subscribers_sync_ends_on_twitch_trailing_cursor_when_rows_match_total`
  (trailing cursor to an empty page, repeated cursor, replayed records)
- `subscribers_cursor_rejections_preserve_stored_roster` (repeated, stalled,
  bad format, truncated: each fails with its reason and the stored 3
  subscribers remain)

## What Aaron should test

With a live or offline session, the log should no longer show
`Twitch subscribers sync failed … roster_pagination_cursor`, and the bank
should colour subscribers. If it still fails, the WARN now carries one of the
new reasons and the counts, which says whether Twitch's `total` and the real
rows disagree.
