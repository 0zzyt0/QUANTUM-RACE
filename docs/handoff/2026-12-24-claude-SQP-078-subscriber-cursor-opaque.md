# Handoff — SQP-078 opaque subscriber cursor (Claude, 2026-12-24)

## Problem

Owner's third live log (installer run #50, `develop 9fe8431`, summarised by Muse in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026639490)): subscribers sync fails with `IntegrityError reason=roster_cursor_format`. Followers sync fine.

## Cause

`pages()` in `crates/suit-twitch/src/helix/read.rs` accepted only cursors of 1–2048 printable ASCII bytes (`valid_cursor`, SQP-076). Twitch's API guide calls the cursor an opaque value to pass back in `after`, with no promise on length or characters. The live subscriptions cursor fell outside that filter. Which rule it broke (length or character class) is not in the log, because the old error carried no shape information.

## Fix

- `valid_cursor` replaced by `CursorShape`: the cursor is opaque; `reqwest` percent-encodes it in the query, so its characters are never a safety issue. Only a runaway cursor over `MAX_CURSOR_BYTES` (64 KiB; the whole response body is already capped at 512 KiB) is refused.
- The refusal (`roster_cursor_format` / `chatters_pagination_cursor`) now carries `cursorBytes`, `cursorChars`, `cursorWhitespace`, `cursorControl`, `cursorNonAscii`, `cursorMaxBytes`, `pages`, `rows`, `total`. Never the cursor, ids or logins.
- Roster snapshot completion is logged at INFO (`suit::live`, kept in the diagnostic log) with `pages`, `rows`, `total`, `trailing_cursor_ignored`, `trailing_cursor_repeated`, `cursor_max_bytes`, `cursor_unusual_chars`. Chatters polls stay DEBUG.
- SQP-076 trailing-cursor handling (`roster_cursor_repeated` / `roster_cursor_stalled`) is unchanged.

## Tests

- `subscribers_accept_any_opaque_cursor_shape`: a 5 KB cursor with `+/=` and one with spaces, tab, `é`, `"%&?#` reach the next request intact (wiremock matches the decoded `after`).
- `subscribers_cursor_rejections_preserve_stored_roster`: a >64 KiB cursor is refused with counts and without the value; stored roster kept.
- Unit test `cursor_shape_tests`.

## What Owner should test

With the new installer: Twitch connected, wait for the roster sync (start or ~minutes). Expected: no `Twitch subscribers sync failed`; the diagnostic log shows `Helix paginated snapshot completed path="subscriptions"` with rows close to the real sub count. If it still fails, the WARN line now says why (reason + counts).
