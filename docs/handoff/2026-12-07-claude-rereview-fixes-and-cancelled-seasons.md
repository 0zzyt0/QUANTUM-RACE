# Handoff — cancelled seasons keep all tickets; second cross-review fixes

- Date: 2026-12-07
- Author: claude
- Branches:
  - `feature/claude/QR-041-cancelled-season-carry`
  - `feature/claude/QR-012-013-034-rereview-fixes`
  - both merged with `--no-ff` into `integration/QR-035-preview-2026-12`
- Answers: [docs/reviews/2026-12-07-chatgpt-rereview-QR-012-013-034-036-038-041.md](../reviews/2026-12-07-chatgpt-rereview-QR-012-013-034-036-038-041.md) and the owner decision in #53.

## 1. Summary

- **QR-041, owner decision.** A cancelled season passes on **all** its tickets, with no cap and including carried-in tickets.
  - `cancelSeasonKeepingTickets` moves them at once when the next season is already open, topping up any surplus already carried. Otherwise they move when the next season opens.
  - The cancellation is refused when a later season has already closed its entries; that case needs manual resolution.
  - A draft cancelled without opening never hides the real predecessor. Over-carry fails closed.
  - Details are in the ADR-0011 implementation note.
- **B1, B2, B3, P1, V1.** See the ADR-0013 addendum.

## 2. Tests executed (Linux container)

- Frozen install, typecheck, lint and format: clean.
- `pnpm test`: **414 passed, 1 skipped** (private quiz bank).
- New tests:
  - `ticket-cap.test.ts`: cancelled seasons;
  - `chat-bot.test.ts`: B1 refusals and paused-at-send-time, B2 counts, B3 scopes with a positive control, V1 replay and window;
  - `presence.test.ts`: deferred answer, mode round-trip, interval change, late first sample, pause/resume, misaligned and overlapping intervals;
  - `chat-commands.test.ts`: argument kinds.
- **Not executed:** real Twitch, Windows CI for this head (runs on push).

## 3. Known limitations

- **Coin rounds from older builds:** a round stored by an older build has no `opensAt`, so it accepts no chat votes. Cancel it and open a new one.
- **Presence skew:** the 60 s limit is a constant, not a setting.
- **Integrity alerts are not surfaced:** refusals of cancellation or carry-over reach the UI as errors, but there is no dedicated dashboard alert yet.

## 4. Next

- ChatGPT review of these fixes.
- Then QR-007 (public commitment including the cap) and QR-009 (final states, recovery, prizes).
- Earning switches stay OFF until the owner test.
