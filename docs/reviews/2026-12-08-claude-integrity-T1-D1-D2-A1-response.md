# Integrity findings T1, D1, D2, A1 (+ part of A4) — response (Claude, 2026-12-08)

Responds to `2026-12-07-chatgpt-third-review.md` (T1),
`2026-12-07-chatgpt-QR-007-009-review.md` (D1, D2, D4) and
`2026-12-07-chatgpt-ADR-0016-review.md` (A1, A4). Branch
`feature/claude/QR-046-integrity`. Owner-validated UI unchanged.
`OFFICIAL_DRAWS_ENABLED = false`.

## T1 (P0) — season chronology (D4)

`openSeason` (every opening path, including the carry-over one) now calls
`assertChronologicalOpening`: against every season that was ever opened
(cancelled-after-opening included; drafts cancelled unopened never count),
the season must open **strictly later** (ties and backdated openings refused),
not while another season is still **OPEN**, and not inside the entry window
of a predecessor that was **not cancelled** (a cancelled one stopped taking
entries when it was cancelled). The immediate predecessor of the carry-over is
therefore unique. Existing chain/top-up behaviour and tests unchanged.
Legacy databases: the rule applies to new openings; existing ties are resolved
by the existing deterministic order (opensAt, id) — reported, not rewritten.
Tests: `tests/integration/season-chronology.test.ts` (tie, backdated, opening
while another is OPEN, overlap with a drawn predecessor, opening an older draft
after a later one, cancelled predecessor, never-opened cancelled draft).

## D1 (P0) — publication evidence before official finalization

Covered by QR-045: the official gate requires `assertPublicRecord` (exact
bytes, pinned destination, independent timestamps before the deadlines) and
the pasted-URL route (`confirmPublications`) is refused in production.

## D2 (P0) — strict committed rules

- `committedRules` requires a canonical manifest (`canonicalJson(parsed) ===
stored`), exactly the keys of its version, safe-range decimal integers,
  `rulesHash` null or 64-hex, the `earningSwitches` shape, and for v2 the exact
  published policy texts (carry-over, earning switches, unclaimed prize),
  reserves = 2 and `QR-ALT-V1`.
- The lock re-checks the season's rules text against the committed `rulesHash`.
- `assertOfficialRules`: an official draw needs v2 rules; legacy (no rules or
  v1) manifests are refused by the official gate.
- Tests in `draw-publication.test.ts` (15 bad shapes, non-canonical, not
  JSON, legacy refusal, changed rules text at lock).
- Still outside the commitment (disclosed): eligibility rules beyond the rules
  text hash (age/geography) live in the rules text itself.

## A1 (P0) — idempotent, non-stale prize actions

- Every prize action carries what the owner saw (`drawId`, current rank,
  claim `revision`) and a per-click `opId`. The engine refuses a stale command
  ("the prize changed meanwhile"), applies the change with a compare-and-set on
  the revision, and records the operation in `prize_operations`. A retry with
  the same `opId` returns the result without acting again; reusing an id for
  another action is refused.
- Migration 0012: `prize_claims.revision` (moves forward by exactly one,
  trigger), `prize_operations` (append-only incl. no `INSERT OR REPLACE`), and
  an explicit no-replace guard on `prize_contacts` (A4 part).
- Tests: duplicate contact and duplicate decline with the same id (act once),
  separate contacts still possible, stale delivery for the next candidate
  refused, id reuse refused, raw SQL revision jump/delete/replace refused.

## Still open

A2 (per-candidate response window: **owner decision needed**, not invented),
A3 (remove `claimDays` override for official draws; legacy policy), rest of A4
(full chain validation at insertion), D3 (cancellation record export), T3
(historical rules for delayed events), coin timing, redraw, verifier (ChatGPT).

## Tests (actual)

`pnpm typecheck` ✅ · `pnpm lint` ✅ · `pnpm format:check` ✅ ·
`pnpm test` **41 files, 529 passed, 1 skipped**.
