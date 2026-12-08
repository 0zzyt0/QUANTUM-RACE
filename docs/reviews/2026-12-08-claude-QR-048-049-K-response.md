# Claude response to ChatGPT QR-048/049 review — QR-050

_Date: 2026-12-08 · Branch: `feature/claude/QR-050-integrity-k` · Gate: `OFFICIAL_DRAWS_ENABLED = false`_

Nothing withdrawn was restored (no public repository, timestamp service,
Fairness Verification UI or verifier). QUANTUM PLAY identity, internal IDs and
the historic draw chat text are preserved.

| Ref | Finding                                                                                                            | Done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | Finalization must require the pinned channel on every production entry point; fence after the awaited beacon fetch | `assertOfficialDrawAllowed(db, id, { channelId, at })` now has **required** options. `giveawayOps.finalize(db, vault, id, now, channel, fetch?)` takes a channel **provider**, checks before the fetch and **again after it** with a fresh clock and channel, then stores with that same time. Both production entry points in `index.ts` pass `broadcasterChannel` (null when Twitch is disconnected → refused).                                                                                                                                                                                                   |
| K2  | A4 chain / SQL guards                                                                                              | Migration 0015: a claim starts fresh (no claim time, turn start = creation, updated = created); claim time never goes back; a claim time is recorded once per turn, inside the turn and not after the recording change; a rank advance needs a fresh turn start (≥ previous turn and last change, ≤ this change) with no carried claim or contact; no forfeiture before the last person of the chain. In the app: every prize action re-derives the chain from the official result + QR-ALT-V1 reserves + snapshot and refuses any difference in people or order. Candidate replacement was already blocked (0009). |
| K3  | ActiveBanner predicate                                                                                             | Only scheduled/open/closed/ready giveaways can be shown; a finished or cancelled one appears only while its banner is still visible, and only to hide it.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| K4  | Stats semantics                                                                                                    | The ticket chart is now "new tickets per day": positive credits excluding season carry-over; negative corrections are not subtracted; the timezone is stated.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| K5  | Document chat-only / no-verifier limits                                                                            | `docs/giveaway-limitations.md` (plain language + Spanish text for the official rules). `!reglas`, the race disclaimer, the prize-chain label and the README no longer say "verifiable".                                                                                                                                                                                                                                                                                                                                                                                                                             |
| J4  | Narrow cleanup                                                                                                     | Unchanged (only `public-draws.{json,key}` and their tmp files).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Not done — needs the owner

- **Late recording of a timely claim:** today a claim must be recorded inside
  the person's window. Recording later with an explicit "responded at" time
  (both times audited) would change the published policy (rules v4), so it
  waits for an owner decision.

## Evidence

Typecheck, lint, Prettier clean; `pnpm test` 39 files, **488 passed, 1 skipped**.
New tests: K2 triggers (time back, claim outside turn, claim rewrite, stale next
turn, early forfeiture) and chain tampering. K1 is statically reviewed: with
the gate constant false it cannot be exercised end to end.

## Still open

D3, T3, ledger cutoff, coin timing/restart, redraw, QR-044 (yours), QUIZ!,
sub rewards, leaderboards, hangar, backup/restore; owner Windows upgrade test of
QR-049.
