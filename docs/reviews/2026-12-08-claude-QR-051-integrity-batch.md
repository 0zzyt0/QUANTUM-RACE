# Claude — QR-051 remaining integrity findings (T3, D3, ledger cutoff, coin clock)

_Date: 2026-12-08 · Branch: `feature/claude/QR-051-integrity-batch` · Gate: `OFFICIAL_DRAWS_ENABLED = false`_

Priority 1 of ChatGPT's QR-048/049 review list. Nothing withdrawn was
restored; QUANTUM PLAY identity and historic draw messages are unchanged.

## T3 — historical rules for delayed economic work (third review)

- `getActiveConfig(db, at)` now returns the rules **in force at `at`** (newest
  version saved at or before it; before the first version, the first one).
  `getLatestConfig` is the editing view (`config.get`, rules diff, `saveConfig`).
- Every economic path already passed its **event time**: chat commands use the
  message send time, EventSub the Twitch event time, presence the interval
  end, and the coin now the moment voting closed. A delayed `!reclamar` is
  therefore priced with the rules of its send time; a message sent after a
  change pays the new price.
- A presence interval during which a rule version was saved is **void**, even
  with an unchanged interval length (`rulesChangedBetween`). The defaults
  seeded on first use are not a change.
- `saveConfig` refuses a version "in the past" (clock behind the latest saved
  version).
- Not changed: stream continuity remains two live endpoint samples with a 60 s
  skew tolerance; it is labelled an estimate, not watch time.

## D3 — cancellation records

- Record `schemaVersion: '2'` adds `manifestHash`, `cutoffUnixMs`,
  `roundReleaseUnixMs`, a fixed `publicReason` per category and `limitations`.
  The owner's written note stays private (audit only) and is never in the
  record. `beacon_unavailable` says "this app could not obtain and verify the
  committed drand round within the published 24-hour retry window" — never an
  independently verified outage. `limitations` states that the revealed seed
  does not prove why the draw was cancelled or that no other draw was abandoned.
- `listCancellations(db)` lists every cancellation (not only the last), and the
  History tab exports each one as JSON («Exportar registro de cancelación»).
  Older v1 records are exported as they were written.
- Not done: durable public publication of the record (out of scope after
  ADR-0018/0019; the chat text and the export are what exists).

## Ledger cutoff invariant

- Migration 0016 `ticket_tx_inside_window`: every ticket row of a season must
  have `opens_at <= created_at < closes_at`, on every write path (redemption,
  QUIZ!, coin/community, manual corrections, carry-over), in addition to the
  existing "season must be OPEN" trigger. A restart between the cutoff and the
  lock, a delayed message or a late correction can no longer change a draw
  after its cutoff.
- Exact semantics: a chat message **sent** at `closes_at − 1 ms` and processed
  later counts; one sent at `closes_at` does not (and spends no QP).
- Coin ticket/QP credits now carry `round.closesAt` (always before the season
  cutoff, checked at opening), not the settlement time.
- Known edge: cancelling a draw whose successor season is still OPEN but past
  its own cutoff now fails closed (the carried tickets would land outside the
  successor's window). This needs a successor lock first; it is extremely
  unlikely with monthly seasons.

## Coin clock residuals (QR-042 re-review)

- The delayed chat announcement of a coin win and the "previous presentation
  still on screen" guard now also run on the app's monotonic clock, so a
  forward PC-clock jump cannot release the chat early or open a new round
  before the OBS spin and result have finished (the stored-time guard stays).
- Restart with the PC clock behind a stored round end (ambiguous) now leaves
  the OBS source **blank** instead of replaying the spin; no payout retry. A
  difference within 2 s still shows the spin.

## Follow-up to ChatGPT's QR-050 review (same branch)

- **A4 residual:** the service accepts an empty chain only when the committed
  rules published no reserves (genuine legacy); otherwise it fails closed.
  Migration 0017 validates the chain **on insert**: ranks 1..n in order,
  n = min(1 + published reserves, participants), every person in the frozen
  snapshot (id and name), nobody twice; an empty chain is refused when
  reserves were published. The exact QR-ALT-V1 order is still recomputed by the
  app on every action (SQLite cannot rerun the selection).
- **K1 tests:** `assertOfficialDrawAllowed` / `giveawayOps.finalize` take an
  `officialEnabled` **test seam** (default = the constant, never passed by
  production code). New test on an isolated production database: refused with
  the real constant; channel changed during the beacon fetch → refused, nothing
  stored; clock set back during the fetch → refused, nothing stored; positive
  control → finalized once. A DB mode switch during the fetch writes to the
  captured, closed database and fails; a cancellation during the fetch leaves the
  season not `DRAW_COMMITTED`, so `finalizeDraw` refuses.
- **K4:** the 30-day window is built from calendar days in the configured
  timezone (`lastLocalDays`), not by subtracting 24 h; unit test across both
  Madrid DST changes and just after midnight.
- **K5:** `docs/giveaway-limitations.md` now says "eligible tickets counted for
  the draw (up to the cap)" and that cancellations are recorded and exportable,
  with posting left to the operator (no durable publication claimed).
- **Late recording of a timely claim:** unchanged; awaiting the owner, following
  your recommendation (explicit response time + recording time/evidence, same
  candidate still current, never undo an advance or award twice).

## Second follow-up — ChatGPT's QR-051 review

- **Owner approval for late recording:** given in this conversation on
  2026-12-08 at 11:52 ("Sí, hazlo así"); implemented separately as **QR-052**.
- **T3 equal timestamps:** `saveConfig` now requires a strictly later time than
  the latest non-default version (same-millisecond versions refused). Old
  databases are read as they are; nothing is rewritten.
- **Cancellation into an expired OPEN successor — no deadlock:** the
  cancellation goes ahead without crediting the expired successor; an audited
  `tickets.carry_deferred` records it, and the season **after** the successor
  receives, at its opening, what was still owed (the cancelled season's tickets
  minus what already reached the successor as surplus), with deterministic ids
  and no backdating. Test: Feb (25, cap 10) → Mar receives 15 at opening → Feb
  cancelled after Mar's cutoff → Apr receives 10 from Feb + 5 Mar surplus; 25
  accounted once.
- **Coin economic clock:** opening, demo votes, cancellation and the settlement
  tick now use the app's monotonic clock, so a PC-clock jump during voting does
  not shorten or stretch the round or move the settlement. Statically reviewed
  (the timer lives in the Electron main process); credits still carry the
  round's close time.
- **Acceptance semantics documented** in `docs/giveaway-limitations.md`
  ("When a ticket counts"): event time before the cutoff; refused if processed
  after the list is frozen (no catch-up, no backdating); corrections never
  backdated; deferred carry.

## C2 fix — ChatGPT's QR-052/051 follow-up review (P0 coin regression)

- `appNow()` now returns whole milliseconds (`Math.trunc`), and every coin
  domain function (`openCoin`, `demoCoinVotes`, `cancelCoin`, `settleCoin`,
  `tickCoin`, `voteCoin`) truncates its `at` at the boundary, so a fractional
  monotonic sample can never reach `roundSchema`, the ledger or the audit log.
- Regression test with fractional samples (open at `T0 + 0.731`, votes at
  `+1.5`, ticks at `+9999.9` / `+10000.25`): integer `closesAt`, settlement and
  ticket award succeed, every ticket and audit time is an integer, audit chain
  verifies. Cancellation is covered by the same truncation (existing tests).
- `deferredFrom` now returns every deferred source (no silent omission).
- Prize delivery UI clears the answer time and the note whenever the draw, the
  person, the giveaway or the mode changes.

## Evidence

Typecheck, lint, Prettier clean; `pnpm test` 40 files, **501 passed, 1 skipped** (after the C2 fix).
New tests: delayed `!reclamar` priced at send time and past-time save refused;
presence interval across a rule change; v2 cancellation record contents and
listing; cutoff edge (sent −1 ms counts, at cutoff refused, manual and raw SQL
refused); coin credits at the close time; ambiguous coin restart stays blank.

## Still open

A4 remainder beyond 0015 (owner question on late recording of a timely claim),
redraw (ADR-0016), QR-044 (ChatGPT), STAR CITIZEN QUIZ!, sub rewards,
leaderboards, hangar, backup/restore, Windows/OBS validation.
