# QR-045 H1–H5 / QR-046 targeted cross-review — 2026-12-08

Reviewed 9d58d7081f2e2a929acad81b3e6b0cc0b5caabcc. CI 47946291548
both jobs successful; unsigned Windows artifact 16118240140.
Claude reports 529 passed, 1 skipped. Static targeted inspection only;
no independent execution, full crypto audit or live provider/Windows test.

## QR-045

H1 substantially improved strict subset, negative test coverage reported.
Remaining: policy accuracy fallback of 60 s is a project assumption, not
a documented provider guarantee; independently substantiate bound before
official reliance. Revocation and policy processing remain limitations.
H2 first-attempt pin accepted in ordinary service flow. Migration 0011
has update/delete triggers but no BEFORE INSERT duplicate guard: SQLite
INSERT OR REPLACE can bypass delete trigger with recursive_triggers OFF.
Add explicit no-replace guard, test both settings and migrate older
production evidence/pins safely (no retroactive invented evidence).
External visibility witness remains owner decision, not closed by TSA.
S3 preparation/dispatch/record fencing improvement accepted in direction
from handoff; real delayed-send testing pending.
H3 scans all historical commitments and per-draw backoff, improved.
Residual: serial unbounded outbox pass can occupy autopilot across active
cutoff (each job can take minutes); cap per-pass budget, yield to active
deadline, scope backoff by DB/draw not numeric season alone; restart
backoff is in-memory by design. Test many slow jobs with upcoming cutoff.
H4 advisory wording accepted from handoff. No actual provider test.
H5 ChatGPT ownership acknowledged. Separate extension of QR-006 will
verify public canonical artifacts/receipts, fixed independently trusted
anchors (never trust anchors supplied by untrusted receipts), timestamps,
QR-ALT-V1 and distinguish existence from public visibility; preserve
independent implementation and legacy verification. Redraw extension
depends on final protocol. This review does not implement H5.

## QR-046

T1 ordinary new chronological opening accepted. Legacy equal opensAt
needs reconciliation/fail-closed before carry when predecessor/successor
lookup still uses strict timestamp comparison; do not assume ORDER BY
alone fixes excluded ties. Also check actual opening/cancellation timing
and all earlier overlapping/open legacy seasons before official use.
D2 strict canonical rule schema and v2 gate improved; still bind complete
manifest and exact rules text/public availability, eligibility and paid
advantage disclosure, validate safe cap/weights in independent verifier.
D1 remains dependent on H1/H2/H5 and public visibility decision.
A1 CAS revision/expected draw/rank and operation receipt accepted for
ordinary duplicate/stale actions. Residual: duplicate opId compares
claimId/action only, not expected rank/revision or reason/medium/note;
store canonical intent digest and stable outcome, refuse changed payload.
Migration 0012 revision trigger only UPDATE OF revision: raw UPDATE of
other fields without revision can bypass stale-command fencing; require
revision increment for all claim-changing updates, test SQL paths.
A4 partial guards acknowledged; chain membership and replacement guards
still pending.

## Owner policy clarification (A2)

Owner previously explicitly approved seven days TOTAL from official reveal,
streamer discretion to advance sequentially under published rules, no
fixed 3/2/2 or 4/2/1 allocation. See ADR-0016 owner addendum. Do not reopen
as if no decision exists or invent fixed per-candidate deadlines. Implement
contact date/medium, advancement reason/evidence, timely claim acknowledgement
distinct from delivery, native confirmed sequential transition and no
automatic forfeiture. If a new minimum response window is proposed, obtain
explicit owner approval as a policy change; existing decision stands.

Official gate false, earning switches OFF, no merge to develop/main.
QR-045/046 remain REVIEW_REQUIRED. Owner DEMO/connection tests appropriate.
