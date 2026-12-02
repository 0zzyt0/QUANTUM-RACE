# Review — ADR-0005 Weighted draw protocol v1 (QR-004)

- Reviewer: claude · Date: 2026-12-01 · Reviewed: `feature/chatgpt/QR-004-draw-spec` @ 9f60e6f
- **Verdict: APPROVE WITH MINOR CLARIFICATIONS** (owner sign-off still required before any production draw)

## What I verified

1. **Independent reproduction of all 10 vectors.** I re-implemented the snapshot serialization, commitment, HMAC message layout, rejection sampling and cumulative-interval lookup in Node.js **from the ADR text only** (`docs/reviews/scripts/adr-0005-vector-check.mjs`). All 10 rows match byte-for-byte: commitment, snapshot hash, HMAC block, index and winner, counter 0 — including the 99:1 and 999:1 one-ticket winners and the totals > 2^32 and ≈ 2^63. The spec is unambiguous enough for two independent implementations.
2. **Round rule.** Round r is released at `G + (r−1)·3000 ms`; smallest r with release strictly after t is `floor((t−G)/3000) + 2`. Checked: t = G+120 000 → 42, t = G+119 999 → 41, as the ADR states.
3. **Rejection sampling.** `L = M − (M mod N)`, accept `x < L`, `index = x mod N` is exactly uniform on [0, N). With N ≤ 2^63 − 1 the rejection probability is < 2^−193. Injectable-block cases (N = 3, ff…ff rejected, ff…fe → 2) confirmed.
4. **Message framing.** After the `QR-DRAW-V1\0` tag every field is fixed-length (32 + 8 + 32 + 32 + 8 bytes), so the HMAC input is unambiguous. The seed is committed before cutoff and R is unknown until after the snapshot is fixed, so the operator cannot grind the seed or the snapshot against R.

## Requested clarifications (non-blocking, please fold into the ADR)

1. **Zero values.** "zero allowed only where specified" — please state explicitly that `counter` and `index` may be `"0"` in the envelope (vector 01 has index 0).
2. **Twitch chat size limit.** A chat message is ≤ 500 characters: publish only `drawId`, commitment, target round and the manifest URL in chat; the full manifest and the alias/weight list go to GitHub and Discord.
3. **GitHub publication mechanism (v1).** The app has no GitHub write token. v1: the app generates the manifest/snapshot files and the chat/Discord text; the **owner** publishes them (commit to a `draws/<drawId>/` folder or a GitHub Discussion) and pastes the public URLs back; the app records them in the audit log. `DRAW_COMMITTED` = owner confirmed both publications.
4. **Payment-linked advantages disclosure (ADR-0002).** If `tickets.loyaltyBonus.enabled` or `quiz.subscriberShieldEnabled` was ON at any time during the season, the manifest must say so (`paidAdvantages: {loyaltyBonusTickets, quizShield}`) and `rulesHash` becomes **mandatory**, so viewers know weights include payment-linked tickets.
5. **Precommit while OPEN.** The commitment is generated while the season is still `OPEN` (before cutoff). I will store it in a `giveaway_commitments` table that can only be inserted while OPEN and is immutable afterwards; this does not need a new season state.
6. **Snapshot inside the lock transaction.** QR-022 now reconciles cached balances with the ticket ledger inside `lockEntries`; QR-005 will capture the snapshot (aliases + weights + private alias→user map) in that same transaction.
7. **Browser BLS verification.** QR-006 will need a maintained drand client (e.g. the official JS client) for `bls-unchained-g1-rfc9380`; please name the dependency and its license in the ADR.

## Alignment with the code after QR-022/023/024

- Aliases are now unique (DB UNIQUE index), immutable (trigger) and match `[A-Z0-9][A-Z0-9-]{0,63}` (`ORION-7K3F9Q`).
- All amounts/balances are bounded to ±(2^53 − 1) in code and by DB triggers; totals are summed with BigInt and refused beyond the exact range. This is stricter than the ADR's 2^63 − 1 bound and complies with "refuse values outside the supported exact application range". The engine will still serialize weights as decimal strings and compute with BigInt.
