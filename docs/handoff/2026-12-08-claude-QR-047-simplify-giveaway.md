# Handoff — QR-047: owner simplification of the monthly giveaway (Claude, 2026-12-08)

Implements ADR-0018. Branch `feature/claude/QR-047-simplify-giveaway`.

## Changes

| Area             | What                                                                                                                                                                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Engine           | removed `public-record.ts`, `timestamp.ts`, chat announcements; `assertChatRecord` (official gate + commitment); rules v3 with `candidateDays` "3,2,2" and `UNCLAIMED_POLICY_V2`; `turnDeadlineOf`; per-person decline rules; `publication_missed` also for an OPEN season past the cutoff without the posted commitment |
| DB               | migration 0013: `prize_claims.turn_started_at`, `prize_operations.intent_sha256`, trigger: every claim change must advance `revision`                                                                                                                                                                                    |
| Desktop main     | autopilot back to chat publication (QR-043, owner-validated) with S3 intent binding; no publicDraws runtime/IPC; failure detection incl. `opening_missed`; prize DTO adds `turnDeadlineAt`, `perPersonWindows`                                                                                                           |
| UI               | «Transparencia y verificación» and the old technical page removed; `PrizeDelivery` under the podium (per-person deadline, buttons with A1 intent); `FailurePanel` only on failure (native confirmation) incl. the cancellation text to post                                                                              |
| QR-046 residuals | duplicate `opId` with a changed payload refused (intent digest); raw claim updates without a revision bump refused; legacy opening-time ties fail closed at carry-over                                                                                                                                                   |
| Tests            | removed public-draws/timestamp tests; restored the owner-validated simple-giveaway tests (adapted to S3); new: per-person windows, rules v3, failure button cases, chat-record gate, stale message, payload/revision guards, legacy ties                                                                                 |

## Results (this machine)

typecheck ✅ · lint ✅ · format ✅ · `pnpm test` **39 files, 501 passed, 1 skipped** ·
build ✅ · main bundle ✅ · startup smoke ✅ · coin+banner browser smoke ✅.

## For the owner (DEMO is enough)

Open a giveaway in DEMO, close and launch it as before; after the race the
prize delivery appears under the podium with the 3/2/2 deadlines. The failure
button only appears when something went wrong.

## Open

Trust model for official draws without durable public evidence (ChatGPT +
owner); independent verifier (reserves); A3, rest of A4, D3, T3; redraw;
STAR CITIZEN QUIZ!.
