# Handoff — reserves (QR-ALT-V1), 7-day claim chain; redraw designed

- Date: 2026-12-07
- Author: claude
- Branch: `feature/claude/QR-009-alternates-and-claim-chain`, merged with `--no-ff` into `integration/QR-035-preview-2026-12`
- Spec: [ADR-0016](../adr/0016-reserves-claim-chain-and-redraw.md). The owner decided this on 2026-12-07, in answer to the open questions of ADR-0015.

## Changes

- **`select.ts`:** `drawAlternates` (QR-ALT-V1).
- **`envelope.ts`:** `alternatesFromEnvelope`, which self-checks the envelope first.
- **`lifecycle.ts`:**
  - manifest rules v2: `alternates`, `alternatesAlgorithm`, `claimDays` and `unclaimedPolicy`;
  - `committedRules` accepts v1 and v2;
  - new constants `DRAW_ALTERNATES = 2` and `PRIZE_CLAIM_DAYS_TOTAL = 7`.
- **`delivery.ts`:**
  - the reveal fixes the candidate chain from the published rules;
  - `declined` passes the prize on, and after the last candidate the claim is `forfeited` (a new draw is due);
  - `delivered` completes the season;
  - a claim opened before 0009 falls back to the winner only.
- **Migration 0009:** chain columns and triggers (immutable chain, the turn moves +1 only, back to pending only together with the turn).
  - Upgrade from b3af99e checked: 9 → 10 migrations, with a backup made.
- **Desktop:**
  - step 5 shows the chain and the current turn, with the button «No reclama → siguiente» and a "new draw due" notice;
  - the native confirmations name the person whose turn it is;
  - the IPC action is now `declined`.

## Tests

- Typecheck, lint and format: clean.
- `pnpm test`: **433 passed, 1 skipped**.
- New tests in `tests/unit/draw-alternates.test.ts`:
  - the counter continues and nobody is repeated, recomputed by hand over all shared vectors;
  - fewer participants give fewer reserves;
  - the conditional probability check;
  - recomputed from the envelope alone, with a snapshot vector;
  - tampering is rejected.
- `draw-delivery.test.ts`:
  - the chain is the QR-ALT-V1 order;
  - passing on twice, then unclaimed: the season stays `PRIZE_PENDING`;
  - a reserve receives the prize;
  - the database refuses rolling back the turn or changing the chain.
- `draw-publication.test.ts`: rules v2.

## Also in this branch (ChatGPT QR-007/009 review and owner policy in ADR-0015)

- **Contacts:** the medium and date/time of each contact are recorded (`prize_contacts`, append-only).
- **R1:** decline reasons; `expired` only after the deadline.
- **R2:** list of unfinished draws, and `giveaway.status` takes a `seasonId`.
- **R3:** guards on the claim table: no replacement, must match the draw and winner, coherent times; the season state is checked in `updatePrizeClaim`.
- **R4:** visible reveal failure.
- **Packaging review:**
  - the bundle scan is now recursive;
  - new `scripts/smoke-start.mjs` launches the built app with an empty data folder under Xvfb and checks it stays up, logs no load error and creates its database. It runs in CI.
  - Checked locally that it **fails** on the old broken dependency layout and passes on the fixed one.
- **Tests:** 436 passed, 1 skipped. New delivery tests: R1, R2, R3, contacts.
- **Not addressed yet:** QR-007 D1–D4 (publication attestations, a stricter rules schema, a richer cancellation export, chronology). They are next.

## Not done

- The redraw: designed in ADR-0016 §4, waiting for review.
- QR-ALT-V1 in the independent verifier (ChatGPT, optional).
