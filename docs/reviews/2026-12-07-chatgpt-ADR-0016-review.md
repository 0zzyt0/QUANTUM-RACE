# ADR-0016 cross-review — 2026-12-07

Reviewed checkpoint 12e9caa4156cf78200f80ed471e92fc81dd0f2db. CI 47840270544
success; unsigned Windows artifact 16068357972. Claude reports 436 passing
tests, one skipped private-bank test, and Linux Xvfb startup positive and
negative controls. Static review only; no new independently executed probes
or installed Windows test. PR #47 remains draft and unmerged.

## QR-ALT-V1 — algorithm accepted on source inspection

The winner remains unchanged. Continuing the accepted HMAC counter, excluding
previously chosen participants, recomputing the remaining integer total and
rejection threshold, and selecting by half-open cumulative intervals is a
correct weighted selection without replacement for validated canonical rows.
No additional entropy or discretionary reserve selection is needed. The
conditional probability is proportional to remaining weights, not the original
unconditional winner probability. Fewer than three participants yield fewer
reserves. The reported fixture is winner voidcutlass27, reserve 2
vanguardhornet10 (counter 1/index 249), reserve 3 pulsarastro5 (2/192).
I have not independently recomputed that fixture in this review.

For QR-006 extension: independently derive reserves only after full envelope
verification; compare against the original published manifest policy. An
envelope alone establishes the mathematical reserve sequence, not that reserves
were authorized by the published rules. Keep old manifests compatible and label
legacy winner-only policy. Add vector, rejection, exhausted counter and small
roster tests. Coordinate a separate task claim before coding.

## Claim chain — changes requested

- A1 (P0): updatePrizeClaim takes seasonId/action but no expected claim/rank or
  operation ID. A retry of a successful declined action can advance the next
  candidate, and duplicate contact calls append again. A stale delivery command
  can address the wrong current candidate. Bind native confirmation to immutable
  drawId/claimId/current rank and expected revision, recheck atomically, persist
  idempotency key/outcome. Test duplicate decline, stale delivery and contact
  retry, including restart; legitimate separate contacts remain possible.
- A2 (P0): seven total days has no per-candidate response window. no_response
  can pass immediately without contact evidence, while expired can only pass
  after the shared deadline, potentially leaving reserves no opportunity.
  Establish owner-approved published allocation or explicit advancement policy
  within the seven days, with minimum contact/response opportunity, evidence
  for refusal/ineligibility and no silent extension. At deadline distinguish
  timely claim from later physical delivery. Do not treat delivery after seven
  days as necessarily late claim. Clarify who may claim when. Do not invent
  a 3/2/2-day policy without owner approval.
- A3 (P1): revealWinner accepts optional claimDays override even for committed
  v2 rules; remove override for official draws. Legacy pre-0009 existing claims
  preserve their deadlines; old committed but unrevealed draws need explicit
  legacy policy, not silently replacing previously advertised 14 days.
- A4 (P1): SQL insert guards check first user only and allow arbitrary remaining
  candidates (including duplicates/nonparticipants); no-replace checks unique
  season/draw but not primary key collision. Contact table has no explicit
  primary-key replacement guard. Validate contiguous ranks, unique IDs, names
  and membership at insertion; service must verify exact deterministic chain.
  Refuse forfeited before last rank at DB boundary. Preserve reason/evidence
  and expected season state in atomic transition. Test SQL replacement with
  recursive_triggers off and on, invalid chain, forged candidate and early close.

## Redraw design — conditionally acceptable, not implementation approval

A new attempt is distinct from a reroll of the immutable original. Preserve
exact original canonical names AND weights, including prior nonclaimers;
no current balances, renames, cap recomputation or extra tickets. New seed,
unique drawId, fresh future quicknet round, published manifest and new
snapshot hash. Link original and immediately preceding attempt and original
prize obligation; no concurrent attempts, no attempt after delivery, no
skipped attempt number. Store claims and all operations per draw/attempt rather
than season alone, including race and recovery selection; season remains
PRIZE_PENDING until delivery. Carry-over must continue to refer to original
season snapshot exactly once. A failed redraw cancellation must terminate
only that attempt, reveal its seed and preserve the original prize obligation;
do NOT call ordinary cancelSeasonKeepingTickets on the original finalized
season or carry its full tickets again. Explicitly design retry after cancelled
attempt, not just predecessor forfeited guard. No alternate selection of seed
or beacon after release. Define later day in season timezone, scheduling and
publication attestations, with no silent abandoned attempts. Verify public
lineage by comparing original and attempt manifests/snapshots; ordinary
envelope verification alone cannot prove same list. Add migration and crash,
duplicate attempt, failed attempt, delivery race, old-season carry-over tests.
D1–D4 and T1–T3 remain open, especially public publication evidence and
chronology. Keep cap null and real earning switches OFF for initial testing.
No official giveaway authorization, no merge to develop/main.
