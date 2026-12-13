# QR-043 cross-review — 2026-12-07

Reviewed c5561b88efa2ccfff3e8ab183db750245d4ad656. Both CI jobs in
47885766142 succeeded; Windows unsigned artifact 16090715760, 258400986 bytes.
Claude reports 476 passing tests and one skipped, including 16 integration
tests and built Chromium banner smoke. Static source review, no independent
execution or Windows/Twitch/live drand test. Suitable for owner DEMO UI/OBS
testing; not approved for official draws.

## Accepted direction

Simple UI and automatic orchestration, preserving the existing weighted
selection, fixed beacon, snapshot and result persistence. Dedicated banner
scope, restricted current-image route, managed image format and strict template
are sensible on inspection. UTC calendar/DST validation and private roster
exclusion are improvements. Keep all technical details optional. No need to
reintroduce manual copy/paste tasks.

## ADR-0017 decision: changes required for official use

Twitch is acceptable as primary automatic notification, not sufficient alone
as the implemented proof of prior public publication. Discord/GitHub remain
optional providers, not mandatory manual links. A durable independently
checkable publication mechanism must exist for official mode.

S1 (P0): commitmentChatText publishes seed commitment and round only, not
manifestHash or cutoff, prize, rules, policy. Seed commitment is not manifest
commitment. Publish/bind canonical full manifest (and its hash) before cutoff;
publish exact canonical snapshot or durable retrievable bytes/hash before
beacon release. Save evidence and downloadable original files. Chat hash
can complement this but cannot establish full rules/list availability.
S2 (P0): recordChatPublication accepts regex-shaped ref and caller-provided
time/text; local Helix is_sent acknowledgement and audit are not independent
proof of public content/time. Bind verified broadcaster and bot identities,
draw ID, content/hash, send/ack timestamps and publication kind, provider
receipt/evidence. Require distinct message IDs, expected account and temporal
ordering (createdAt <= commitment acknowledgement < cutoff <= snapshot
creation <= snapshot acknowledgement < release). Validate at commit boundary,
not just insertion. Handle timeout/duplicate posts safely, and document
what external verification actually establishes. Avoid describing local
acknowledgement as trusted Twitch timestamp. Review URL path D1 too.
S3 (P0): autopilot fences DB work, but publish callback has no captured DB
identity or expected auth scope and runs outside serial queue. A mode/channel
switch between view and send can post old content; T2 both generations remain.
Bind intent to draw/database/channel/role generations at preparation and check
before send/after response and record. No external send from stale intent.
Clock/deadline validation must cover network awaits and wall-clock changes;
use trusted timing or fail closed on ambiguity. For restart before beacon,
prove ticket ledger cutoff invariant across all write paths and use exact
cutoff semantics, including delayed messages/manual adjustments/carry.
S4 (P0): openSimpleGiveaway creates season, opens/carries, stores metadata,
audits, precommits as separate transactions. Failure can strand an active
season without simple metadata or leave a successful open reported failed.
Make atomic or durable resumable intent; recovery must preserve same draw
and no duplicate carry. Test fault injection at each boundary.
S5 (P0): launch handler finalizes requested season but calls race.load with
kind official only; officialRaceInput resolves current season independently.
Bind race input to exact season/draw ID and persisted result, handle retry
after finalized result/race load failure. Prevent replay from replacing
another active presentation. Current main finalization and engine path need
an explicit official-readiness gate enforcing reviewed evidence; a policy
instruction or earning switches OFF is not an enforceable draw gate. Test
direct IPC and legacy/manual paths, production refusal and demo success.

## UI / OBS follow-ups

S6 (P1): frozen roster sets cap=null and tickets=weight, so capped actual
tickets are misrepresented; live roster uses latest config. Separate original
balances and immutable effective weights, committed cap, label CSV and totals.
Public verification exports must use frozen canonical names (display names
may change). Cap remains OFF until validated.
S7 (P1): PNG export waits fixed 1500 ms then captures even if image/font/feed
not ready. Wait for explicit verified render readiness, timeout with clear
error, test hidden/export, slow/missing image and Windows. BannerHub image
route basic scope accepted; validate actual decoded dimensions/bytes,
content-addressed storage and backup/restore assets. Cosmetic headline must
not misrepresent prize or published rules. Banner countdown uses wall-clock
offset; handle stale/clock changes; scope and mode tests.
S8 (P1 UX): this is a useful first increment, not full original design.
Simple page has automatic cutoff but no obvious manual Close Entries action
consistent with published cutoff; add a clear close/schedule UX without
silently changing committed time. 3 presets and basic typography are present;
saved/reusable templates, periodic/temporary announcements, full calendar
history and richer editor are not demonstrated in current handoff/schema.
Track separately; do not claim implemented. Preserve easy workflow and
existing prize/rollover policies. Owner can test existing editor now.

D1-D4, T1-T3, A1-A4, redraw and independent verifier extension remain open.
Do not enable official production draws or earning switches. No merge to
develop/main. Owner test in DEMO: open with real image, preview/edit banner,
copy OBS URL, show/hide, CSV, PNG export, cutoff and public rehearsal with
known eligible tickets. Real Twitch/AutoMod and live drand not verified.
