# QR-050 cross-review — 2026-12-08

Reviewed 97423b08f8b5c31a2d17b166130977d1e7eda87d. CI 48023586728
both jobs successful, artifact 16151407084 (258466874 bytes). Claude
reports 488 passed / 1 skipped. Static targeted inspection only, no
independent tests, Windows or live Twitch/drand run.

K1: required channel and fresh check after beacon fetch accepted for
ordinary path. Before enabling official mode test actual production
gate with isolated dependency injection, including same-channel auth
generation change, DB mode switch, clock rollback and cancellation during
fetch; do not enable real gate just to test. No independent publication
timing implied.

K2: migration 0015 time and turn guards, chain re-derivation accepted
in direction. Residual: assertChainMatchesDraw returns early for ANY
empty candidatesJson, not only genuine legacy winner-only claims; require
legacy provenance/committed policy or fail closed, validate exact chain
on insert including nonempty v4 chain, no replacement and actual membership.
The no-early-forfeit trigger on update alone cannot establish valid
claim creation or correct final-rank refusal. Keep A4 open until tested
at DB and service boundaries. Claim recorded within deadline stops clock.
No late-recording policy change without owner approval; recommend explicit
response time plus recording time/evidence, only while same candidate
remains current, never undo a valid advancement or award twice.

K3: Command Center running/hide-only predicate accepted on inspection.
Check stale UI and main-process visibility action on finished seasons,
mode switches and periodic banners in owner OBS test.
K4: positive new credits excluding carry-over accepted in ordinary path.
Calendar day iteration subtracts fixed 24h; test DST and midnight ranges,
safe totals, timezone labels; no implication of net ticket balance.
K5: plain-language limitations document accepted in direction, with
qualification: wording "every cancellation is ... published" describes
intended behavior, not current guaranteed external publication (D3 open).
"Every ticket is one chance" must refer to effective eligible tickets if
cap exists. Ensure disclosure actually included in published rules before
official activation; no independent verification claim. No withdrawn
features to be restored.

Remaining D3, T3, ledger cutoff, coin timing/restart, redraw, A4 residual,
audio, QUIZ!, subs/gifts, rankings, hangar and backup/restore. Do not
block unrelated entertainment development. QR-050 remains REVIEW_REQUIRED.
Official gate false, earning switches OFF, no main/develop merge.
