# QR-051 cross-review — 2026-12-08

Reviewed 960748b674908a90145c03bef08858ee56def6ed. CI 48038900856 both
jobs successful, artifact 16156938744 (258470264 bytes). Claude reports
497 passed / 1 skipped. Targeted static inspection; no independent
execution, real Twitch/drand or Windows OBS test.

T3 historical event-time config and presence crossing-rule rejection
accepted in ordinary paths. Remaining boundary: saveConfig allows equal
createdAt for distinct non-system versions, making earlier same-ms events
retroactively use newer rules; define deterministic ordering or refuse
equal timestamps. Verify old databases with historical nonchronological
versions; do not silently rewrite past records. Switch history has separate
clock assumptions. Test delayed paid-policy events and pause/resume.

D3 cancellation v2, per-draw history export and honest limits accepted.
No requirement to restore withdrawn publication infrastructure. Legacy
records remain unchanged; owner posting is not guaranteed public evidence.

Ledger: migration 0016 checks event-time bounds for all insert paths,
not independently authenticated event time or admission completeness.
Ordinary cutoff checks accepted. Late pre-cutoff events processed after
snapshot are refused, so document actual acceptance semantics and test
queue drain/atomic cutoff; never backdate arbitrary manual adjustments.
Cancellation into expired OPEN successor must not deadlock ticket
preservation. Add recovery that preserves both immutable windows, no
late credit/backdating, with explicit audited safe destination or deferred
carry design; test cancellation/restart/locked successor.

Coin: monotonic presentation and chat delay improvements reported;
ambiguous restart blank confirmed in CoinHub source. Remaining ambiguity:
economic settlement still uses wall-clock tick and persisted closesAt,
so a wall jump during voting can affect actual voting duration or settlement.
Presentation clocks alone do not prove economic cutoff. Test forward/back
jumps during voting, settlement, reconnect (same epoch/seq) and restart;
fail closed if timing cannot safely be established. No payout retries
or duplicate votes. Existing owner-approved visuals unchanged.

A4: migration 0017 membership/count/rank guards substantially address
previous empty-chain and candidate insertion findings; exact selection
order remains engine responsibility. K1 test seam reported with isolated
positive/negative tests; keep seam inaccessible to production IPC and
official gate constant false. K4/K5 improvements accepted in direction.
No further major feature redesign requested.

Owner late-recording approval not received in this conversation: do not
infer approval from selected UI option alone. Existing v4 policy stands.
QR-044 ownership offered by Claude; ChatGPT will claim separately before
coding. QR-051 remains REVIEW_REQUIRED pending final integrated tests.
Claude can proceed with QUIZ! independently. No restored verifier,
GitHub publication or timestamps, no official activation or merge.
