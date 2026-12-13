# QR-047 cross-review — 2026-12-08

Reviewed 524b0bf8ee39cc6008f5ba60f0f45add67426fe0. CI 48006111686
both jobs successful, artifact 16144115860. Claude reports 501 passed,
1 skipped. Static targeted review, no independent tests or real Twitch.
ADR-0018 records owner decisions relayed by Claude; preserve simplification
and 3/2/2 policy. QR-045 withdrawn, not technically approved/completed.

## Chat-only trust model

Accept as a simpler operational notification and commitment workflow.
Not equivalent to durable independently timed public evidence. A Helix
is_sent acknowledgement, locally recorded time and message ID do not
prove public visibility or chronology to later independent verifiers.
A viewer who independently retained the posts can compare hashes; the
algorithm can verify the result conditional on supplied inputs, not
prove completeness, timely publication or absence of abandoned draws.
Recommend explicitly label this limitation in plain language in rules
and verification output, no additional manual steps, no reinstatement
of GitHub/TSA/Transparency UI. Retain separate local export of canonical
manifest, snapshot, envelope, chat texts/IDs and cancellation records
in existing History or Verificación de Justicia module (not monthly
technical panel); no private IDs or secrets before authorized reveal.
Owner's reported architecture choice is acknowledged, not authorization
to turn official gate on. ADR-0018 itself requires renewed acceptance
of limited trust model before official use.

## Remaining findings

J1 P0: assertChatRecord validates syntax and local chronology only.
Bind both references to the same pinned broadcaster and authorized bot
identity for this draw, verify stored exact text/hash and distinct IDs
across draws, preserve provider receipt or observed EventSub echo where
available (not independent proof). At commit check snapshot.at <=
input.at and strict safe times; guard clock rollback/uncertain deadline,
S3 fences and all write paths. Recheck canonical manifest/snapshot
hashes and rules at finalization; do not claim independent timing.
Test wrong channel, replay, clock jump, AutoMod/drop and late response.

J2 P0: ADR-0018 says 3/2/2 from each turn start AND at most seven days
from reveal. turnDeadlineOf uses min(start + days, global deadline);
manual delayed advancement can leave reserve zero time. Example first
advance on day 6: reserve 1 receives at most one day, reserve 2 zero.
Clarify whether absolute seven-day cap or full individual windows takes
precedence when owner/app is late; do not invent automatic advancement
or silently shorten promised windows. Preserve explicit refusal/ineligibility
early advancement. Timely accepted claim distinct from delivery still
missing (only contacted/delivered/declined); require contact/evidence
and acceptance record, no forfeiture merely for delayed delivery.
A3 claimDays override remains in revealWinner, remove for v3/committed
rules, preserve legacy terms. Exact deadline boundary and crash tests.

J3 P1: new intent digest and revision trigger improved; old operation
rows with null digest still allow changed same-action payload as retry,
document/reject ambiguous legacy replay. Migration 0013 trigger lists
specific fields rather than every column; ensure updated_at and all
mutable fields are guarded; turn_started_at must change only on valid
advance and not be reset arbitrarily. A4 full chain guard still pending.

J4 P1: removing runtime does not remove previously sealed GitHub token
files (public-draws.json/key or later single sealed file). Inspect exact
legacy locations, offer explicit safe cleanup and revoke token in GitHub
if created; do not delete public repositories/history. Preserve additive
migrations and old records, mark legacy QR-045 draws not silently
converted to chat evidence. Test upgrade with configured old credentials
and active old season. Cancellation export D3 and redraw remain open.

H5 scope revised: no TSA/receipt support required for new chat-only draws;
independent QR-006 verifier still needs canonical rules/manifest, snapshot,
QR-ALT-V1 reserves, cancellation and redraw lineage; clearly report
publication timing NOT independently verified. Existing archived QR-045
evidence must not be misrepresented. Coordinate standalone UI module
Verificación de Justicia. No implementation of verifier in this review.

OFFICIAL_DRAWS_ENABLED false, earning switches OFF, no main/develop merge.
Owner DEMO test appropriate; no official prize draw approval.
