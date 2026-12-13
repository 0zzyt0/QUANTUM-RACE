# Handoff — QR-048 integrity fixes and prize claims (Claude)

_Date: 2026-12-08 · Branch: `feature/claude/QR-048-integrity-claims` · Gate: `OFFICIAL_DRAWS_ENABLED = false` (unchanged)_

Nothing from the withdrawn design was reintroduced: no GitHub publication, no
RFC 3161 service, no Transparency panel. The verifier is untouched (ChatGPT's
scope, Fairness Verification module).

## Owner answers (asked 2026-12-08)

1. **Windows:** "Días completos de cada uno" — each person keeps their full
   window from the start of their turn, even when the total passes 7 days.
2. **«Ha reclamado»:** yes — accepting stops that person's clock; delivery can
   come later.
3. **GitHub token:** never created — only automatic cleanup is needed.

## J1 (P0) — chat record binding

`assertChatRecord(db, seasonId, { channelId?, at? })` (used by
`commitWithChatEvidence` and by `assertOfficialDrawAllowed` at finalization):

- both refs must be in the same channel; at finalization the connected
  broadcaster's channel id is passed and must match (when Twitch is not
  connected, `null` is passed and the gate refuses — fail closed);
- no message id of this draw may appear as evidence of another draw;
- for each kind, exactly one `draw.published_chat` audit text exists and it
  equals the text rebuilt now from the stored commitment/manifest/snapshot;
- `sha256(manifestJson) === manifestHash`;
- all times are safe integers, the chronology holds, and the caller's clock is
  not behind the snapshot post.

The snapshot itself is rebuilt from its entries and checked against its hash in
`finalizeDraw` (unchanged).

Tests: mixed channels refused (and the season stays `ENTRIES_LOCKED`), wrong
or unknown broadcaster, replayed message id, a second different text, clock
rollback.

## J2 (P0) — windows and acceptance

- **Rules v4** (`UNCLAIMED_POLICY_V3`): per-person windows are never capped by
  the total. v3 stays readable for draws committed then; `assertOfficialRules`
  now requires v4.
- **A3:** the claim period comes from the committed rules
  (`rules.claimDays`), not from the caller.
- **`claimed` action:** allowed only within the current person's window
  (deadline inclusive); afterwards `no_response`/`expired` are refused, as are a
  second claim or a contact; `refused`/`ineligible` still pass it on, and the
  next person starts a fresh full window with `claimed_at` cleared.
- Boundary tests: decline at exactly the deadline refused, one ms later
  accepted; claim at the deadline accepted, one ms later refused; late
  advancement gives the next person the full 2 days beyond the 7-day total.

## J3 (P1) — operations and triggers

- An operation id recorded without a payload digest (pre-0013) is refused with
  `DUPLICATE_EVENT`, never replayed.
- Migration 0014: `claimed_at`; status flow with `claimed`;
  `claimed ⇔ claimed_at` coherence; `turn_started_at` only changes with
  `current_rank`; revision required for any change including `claimed_at`.
- Clock-rollback guard on prize actions (`at < updated_at` refused).
- **A4 full chain** remains open (not in this batch).

## J4 (P1) — leftovers

`removeLegacyPublicDrawsFiles(dataDir)` runs on startup and removes only
`public-draws.json`, `public-draws.key` and `public-draws.*.N.tmp`. Draws
recorded under QR-045 are not converted. Unit test included.

## Evidence

- `pnpm typecheck`, `pnpm lint`, `prettier --check`: clean.
- `pnpm test`: 40 files, **509 passed, 1 skipped**.

## Still open

A4 full chain, D3 cancellation export, T3, ledger invariant, coin timing,
redraw (ADR-0016), STAR CITIZEN QUIZ!, remaining sidebar modules; QR-044 and
the verifier are ChatGPT's.
