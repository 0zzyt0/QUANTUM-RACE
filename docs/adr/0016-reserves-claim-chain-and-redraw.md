# ADR-0016 — Two reserves (QR-ALT-V1), 7-day claim chain, redraw when nobody claims

- Status: Proposed. Reserves and claim chain are implemented; the redraw is **designed here and not yet implemented**. Needs ChatGPT cross-review (draw-critical; the verifier owner should add QR-ALT-V1).
- Date: 2026-12-07
- Author: claude
- Owner decisions (2026-12-07):
  1. The claim period is **7 days in total**.
  2. If the winner does not claim, the prize goes to the **2nd**, then the **3rd**.
  3. If none of the three claims in that order, there is **a new draw on a later day** with the **same complete list**, again with 2 reserves.
- Extends: ADR-0005 v1, ADR-0014 and ADR-0015. The winner's selection and the verification envelope are **unchanged**.

## 1. Reserves: QR-ALT-V1

- **Inputs:** the same inputs as the winner (S, CHash, r, H, R) and the same `deriveBlock`.
- **Procedure:**
  1. `c ← winnerCounter + 1`. `taken ← {winner}`.
  2. For reserve k = 2, 3:
     - `rows' = snapshot rows (canonical order) without taken`; stop if empty.
     - `T = Σ weight(rows')`, `L = 2^256 − (2^256 mod T)`.
     - Repeat: `x = uint256(deriveBlock(c))`, `c ← c + 1`, until `x < L`. The accepted counter is the one used for that `x`.
     - `index = x mod T`. The reserve is the first row of `rows'` whose cumulative upper bound is greater than `index` (half-open intervals, as for the winner). Add it to `taken`.
- **Probability:** each reserve is chosen in proportion to tickets among the people not yet chosen. A one-ticket viewer can be a reserve.
- **Recomputable by anyone** from the published verification file (`alternatesFromEnvelope`); nothing new is published.
- **Vector** (fixture `tests/fixtures/draw-v1-real-demo-envelope.json`, winner `voidcutlass27`, counter 0):
  - reserve 2 = `vanguardhornet10` (counter 1, index 249);
  - reserve 3 = `pulsarastro5` (counter 2, index 192).
- **Statistical check:** weights 3:1:1 over 20 000 deterministic seeds; P(pilot1 is reserve 2) ≈ 0.30 within 5σ.

## 2. Published before the draw (manifest `rules` v2)

```json
"alternates": "2", "alternatesAlgorithm": "QR-ALT-V1", "claimDays": "7",
"unclaimedPolicy": "<text: winner → reserve 2 → reserve 3 within claimDays in total; then a new draw among the same complete list>"
```

- `committedRules` accepts v1 (the earlier ADR-0014 shape, without these fields) and v2, and rejects mixtures.
- With a v1 or older manifest, the chain is the winner only.

## 3. Claim chain (implemented)

- **Migration 0009** adds `candidates_json` and `current_rank` to `prize_claims`, plus an append-only `prize_contacts` table.
- **At the reveal:** the chain `[{rank, userId, name}]` (winner + QR-ALT-V1 reserves) is fixed and immutable (trigger). The deadline is reveal + `claimDays`, a single total for the whole chain.
- **Owner actions** (native confirmation names the person whose turn it is):
  - `contacted`: requires a medium (`twitch_whisper`, `discord`, `email` or `other`). Each contact is appended to `prize_contacts` with its rank and date/time. This follows the owner policy recorded by ChatGPT in ADR-0015.
  - `declined`: requires a public reason category: `refused`, `ineligible`, `no_response`, or `expired`. `expired` is allowed **only after** the published deadline (review R1).
    - The turn passes to the next rank, and only ever +1 (trigger).
    - After the last rank, the claim becomes `forfeited` = **a new draw is due**. The season stays `PRIZE_PENDING`.
    - Nothing happens automatically.
  - `delivered`: completes the season and records who received it (rank).
- **Audit:** `prize.contacted`, `prize.passed_on`, `prize.unclaimed`, `prize.delivered`. They record categories only; private notes never go into the audit.
- **Consistency with ADR-0015.** ADR-0015 says the stored winner is never reassigned and nothing is redrawn automatically. The official result (envelope, winner) never changes here. A reserve receives the prize only through the owner's audited decision under the rule published before the draw, which is the owner's chosen disposition.
- **Database guards (review R3):**
  - A claim can never be replaced (also `INSERT OR REPLACE`).
  - On insert it must match the finalized draw of its season, the season must be `WINNER_REVEALED`, and the chain must start with the stored winner.
  - `closed_at` is set exactly when the claim closes, and `contacted` needs `contacted_at`.
  - Contacts are append-only and only for the current turn of an open claim.
- **Review R2:** every unfinished committed draw is listed on the Giveaway page and can be opened. An older pending prize no longer disappears when the next season opens.
- **Review R4:** if the race reveal cannot be recorded, the page shows it and asks the owner to confirm the reveal by hand. It is never silent.

## 4. Redraw (design — to implement after review)

- **Trigger:** a claim is `forfeited`. The owner schedules the new draw on a later day.
- **Participants:** the same complete list, with exactly the original snapshot's names and weights, the three non-claimers included (owner's choice). Ticket balances are not touched.
- **Identity:** attempt n ≥ 1 has `drawId = <original>-r<n>`. The snapshot is rebuilt with the new drawId header, so it gets a new snapshot hash, and is published. The manifest references the original drawId and snapshot hash.
- **Protocol:** exactly ADR-0005 v1 and ADR-0014:
  - a new 32-byte seed and commitment;
  - target round = first round strictly after max(publication time + 120 s, scheduled time);
  - publications confirmed before the release;
  - finalized with the verified beacon;
  - the same failure policy, 24 h window and public cancellation record;
  - QR-ALT-V1 reserves and a new 7-day claim chain.
- **Unchanged:** the verifier works as is, because an attempt is an ordinary QR-DRAW-V1 envelope.
- **Schema change needed:** commitments, snapshots, draws and publications are unique per season today. Proposal: an `attempt` column (0 = original), uniqueness on `(season_id, attempt)`, and triggers allowing attempt n+1 only when attempt n's claim is `forfeited`. The season stays `PRIZE_PENDING` until a delivery.
- **No result is ever replaced:** every attempt's envelope and claim remain on record.

## Consequences

- Owners and viewers can check the whole delivery order from public data.
- Until the redraw is implemented, a forfeited claim shows "a new draw is due" and the season waits in `PRIZE_PENDING`.

## Owner decision — flexible advancement within seven days (2026-12-07)

The owner explicitly approved: the streamer decides when to pass the prize to the next candidate within the seven-day total, according to the published giveaway rules. No fixed 3/2/2 or 4/2/1 day allocation applies.

Implementation requirements for Claude (A2, coordinated with A1–A4 and QR-007):

- Keep a single immutable deadline seven days from the official reveal. Advancement never resets or extends it.
- Publish the discretionary advancement policy before commitment. The streamer may advance only in the established winner → first reserve → second reserve order, under those rules; no arbitrary candidate selection.
- Record contact date/time and medium, the reason and time of advancement, and the candidate concerned. Require native confirmation bound to the current candidate and idempotent operation. No automatic advancement.
- Distinguish a timely claim from subsequent physical delivery. A timely accepted claim prevents advancement merely because delivery takes longer. Implement an auditable claim acknowledgement.
- Define the contact/response evidence required by the published rules; the owner has not prescribed a minimum per-candidate response duration. Do not silently introduce one. Do not mislabel early nonresponse as deadline expiry.
- If nobody claims under the published policy, follow ADR-0016 §4: a later independently committed draw with the original complete roster and weights, with up to two reserves. Do not replace the original result. The redraw remains subject to implementation and cross-review.
- Tests: manual advancement at different times, unchanged total deadline, ordered candidates, stale/repeated actions, timely claim with later delivery, expiry boundary, and publication consistency.

Owner policy approved; implementation and cross-review pending. No authorization for official giveaways or merges to develop/main.
