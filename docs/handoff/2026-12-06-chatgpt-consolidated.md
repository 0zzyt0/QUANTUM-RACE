# QUANTUM RACE — Consolidated handoff to Claude

**Checkpoint:** 2026-12-06. ChatGPT continued during Claude's usage limit.
The owner requests cross-review and continuation, not a blind merge or official
giveaway authorization. This checkpoint supersedes older CI status notes.

## 1. Start here

Read AGENTS.md, COORDINATION.md, DEVELOPMENT_STATUS.md and relevant ADRs.
The authoritative board currently lives on feature/chatgpt/QR-004-draw-spec
(PR #28). At this checkpoint develop is still 59977e0 (initial commit).
All PRs below are open drafts, not merged. Inspect current heads before
claiming or editing a task. Keep English code/docs/commits, ES default UI
and EN parity. Claim tasks on the board, separate branches, cross-review,
CI, dated handoff. No force pushes, no credentials or private quiz bank in Git.

The owner confirmed real Windows race animation, OBS browser sources and
NOVA audible commentary on PR #37. This is functional acceptance only,
not a new smoke test of later builds. Preserve these features and user data.

## 2. Verified PR and CI inventory

| PR  | Task / head                        | CI run      | Result         |
| --- | ---------------------------------- | ----------- | -------------- |
| #38 | QR-006 / eeab1a6                   | 46854452858 | Success        |
| #39 | QR-008 / 5c2fcd4                   | 46854549491 | Success        |
| #40 | QR-014 / a46974f                   | 46858054510 | Success        |
| #41 | QR-010 core / c99d34e              | 47354430820 | Success        |
| #42 | QR-010 cinematic preview / 795f242 | 47369538009 | Success        |
| #43 | QR-011 / 311988f                   | 47370600981 | Format failure |
| #46 | QR-033/034 / 8bc47c4               | 47644057671 | Format failure |

Use https://github.com/0zzyt0/QUANTUM-RACE/pull/<number> and
https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/<run>.
#42 is the newest verified complete cinematic preview in this inventory:
artifact 15858567769, quantum-race-windows-unsigned, expires
2026-12-18T15:58:27Z. #41, #38 and #39 lack later cinematic features.
Do not install those over the working preview. #46 has no verified installer
yet. CI success does not equal cross-review. Initial real Twitch authorization on
Windows is now owner-confirmed; other runtime tests remain pending.

## 3. Work delivered and review checklist

### QR-004/006 — Draw specification and independent verifier

PR #28 contains ADR-0005 and ten deterministic vectors; Claude independently
reproduced them with minor clarifications requested. PR #38 implements
packages/giveaway-verifier: strict v2 envelope parsing, BigInt, SHA-256/HMAC
via Web Crypto, rejection sampling, independent quicknet round/signature
checks, CLI and local browser. Shared noble/curves BLS primitive, independent
protocol implementation. CI passed 23 tests and real signed rehearsal
fixture (voidcutlass27, 20/309 tickets). Math and beacon valid; publication
unconfirmed. Review canonical names/decimal/JSON limits, duplicate keys,
counter zero, round timing, signature domain, denial of malformed proofs,
browser packaging and CLI exit codes. Reconcile ADR-0005 with ADR-0007
(real lower-case Twitch logins, no pilot aliases); QR-032 proposed for
identity migration to avoid QR-030 collision. Do not equate cryptographic
validity with complete eligibility or timely publication.

### QR-008 — Statistical verification

PR #39 compares the actual engine with independent Python golden counts
across 410,000 deterministic synthetic draws; seven statistical/boundary
tests passed CI. 99:1 minor won 1010/100000; 999:1 minor won 179/200000;
1:3:6 gave 3017/9083/17900. Includes four equal weights, 1000 participants,
maximum total and injected rejection/boundary blocks. Review independence,
exact test vectors, no test seed in official runtime, CI time, statistical
thresholds and exact last-ticket reachability. Statistics do not certify
operator fairness.

### QR-014 — Security review

PR #40 is based on the owner-tested cinematic preview. Threat model and
regression for mutable VerifiedBeacon: reauthenticate BLS at finalization,
compare bytes and use freshly verified proof. CI green. Review failure
rollback and correct proof path. This is a static review, not penetration
testing. Outstanding P0: QR-007 immutable manifest/rulesHash, pre-cutoff
commitment publication and separate pre-beacon snapshot publication on
Twitch/Discord/GitHub, pinned round and same-round 24h failure policy,
no rerolls. Audit QR-002/022/024/025/030/031 DB and native confirmations.
QR-017 first-official seek/reveal and persisted replay/recovery; QR-018
secure credential storage, queue generation fencing, global callar opt-in,
hard deadlines, delayed winner speech. See issues #6, #8, #15, #18, #19.
No official draws until these gates, review and owner approval.

### QR-010 — Twitch OAuth and Connection Center

PR #41 core SDK, #42 integrated ES/EN desktop preview. Public-client Device
Code Grant; no client secret. Separate broadcaster 0zzyt0 and bot login,
role scopes, sanitized IPC, native confirmations, encrypted safeStorage
(no basic_text/plain fallback), polling/expiry/refresh, single-instance lock.
#42 includes QR-014 plus cinematic features; it ports #41, so avoid
duplicating overlapping changes. Review official Twitch auth contract,
stable Twitch ID binding (not only login), wrong-account/scope rejection,
startup restore, expired vs revoked token, rotated refresh persistence,
timeout/race/cancel/disconnect/reset, DPAPI failure and no secret logs.
Owner now confirms real Windows OAuth authorization of both broadcaster
and separate bot accounts (2026-12-06 screenshot). The UI reports validated
sessions with all expected role scopes. This passes initial real authorization
smoke testing; restart/restore, expiry/refresh, revocation, secure storage
failure, actual API calls and EventSub remain untested. No tokens collected.
Run remaining Windows smoke tests with OBS/NOVA. TopBar.tsx still renders
status.twitchOffline unconditionally; fix it to consume sanitized twitch.info
and distinguish OAuth authorization from EventSub health and stream status.

### QR-011 — EventSub

PR #43 is stacked on #42, not on #46. Standalone SDK: role subscription
plans, bounded Helix and ws transport, session/channel validation, keepalive,
directed reconnect without resubscribe, backoff and gap reporting,
in-memory dedup, normalized stream/subscription/gift/chat events, anonymous
gift handling, Shared Chat filtering. Fourteen tests written, not yet
executed in CI: latest run failed Prettier in eventsub.ts and
eventsub.test.ts. Fix formatting with pinned pnpm; run full CI.
Then review real provider payloads, subscription limits, directed handover,
revocation, deadlines, stale callbacks, bounded buffers and replay cache.
Wire lifecycle into TwitchRuntime and expose sanitized health. Close sockets
on disconnect/identity change/shutdown; protect mode boundaries. No ledger
writes until durable atomic receipts are implemented. Reconcile state after
unexpected gaps, no catch-up rewards. Do not treat memory dedup as durable.

### QR-033 — Independent earning controls (owner request)

PR #46, issue #44. First tab switches QP and tickets independently, default
ON, persist per demo/production DB, audit/native confirmation. OFF preserves
balances and blocks new positive credits; tickets OFF rejects redemption
before QP debit. QP OFF still allows spending existing QP when tickets ON.
Presence/gift paused receipt earns zero, quiz podium zero tickets.
Production switches frozen after precommitment; include effective switches
in published rules. Review pause/resume interval clipping and durable
subscription/gift dedup/order; no deferred catch-up. Check every positive
ledger path and direct service entry; test rollback, mode separation,
manual adjustments, restart, duplicate events, and freeze timing. Owner
requested simple independent toggles; exact freeze/default policy is a
documented implementation choice.

### QR-034 — Heads or Tails (owner request)

PR #46, issue #45. Majority vote, not random coin outcome. Each distinct
viewer has one equal free vote, no paid weighting. Proposed first valid vote
wins, repeated/changed votes ignored. Streamer chooses QP or tickets, 1–1000
per winning voter, 10–180 seconds. Tie/no votes no award. QP is free giveaway
QP. Ticket season/window/cap apply. Demo timer settles atomically with
coin:<roundId>:<userId> IDs and audit; no partial payout. Disabling reward
currency cancels active demo round. Review cap failure, cancellation, crash,
restart, timer, duplicate settlement, stale votes and audit. Verify award
totals and prevent losing voters receiving credits. Actual Twitch votes
are NOT wired: demo only; production methods refuse simulation.
Future commands !cara/!cruz, !heads/!tails via verified chat identity and
durable message receipts, cutoff rules and native owner start/cancel.
Add read-only scoped OBS source and optional NOVA commentary after review.

Owner approved gold embossed UEE = heads/Cara, Vanduul = tails/Cruz.
Actual local sprite committed at
apps/desktop/src/renderer/src/assets/coins/coin-faces.jpg
(320x160, 160px per face, Git blob ac3ec1391ce3d4a85f5ac970c5446dbff697933b).
Original 512px PNGs are in the conversation ZIP, not the repo. CSS uses
left/right halves, 2.4s flip, correct majority landing and reduced motion.
Keep design; improve resolution using original PNGs if provided. Confirm
redistribution rights. No external image fetching. Review visual sizing,
alignment, text labels and animation/reveal timing. #46 latest CI failed
only the format step in CoinGame.tsx and coin.css; tests/build did not run
after that failure. Fix Prettier and execute full suite, then actual Windows
demo. Do not claim test or installer success yet.

## 4. Recommended continuation order

1. Re-fetch heads and read individual handoffs. Fix #43 and #46 formatting,
   run frozen-lockfile install, typecheck, lint, format, tests and build.
   Close review issues in #38/#39/#40/#41/#42.
2. Reconcile foundation and draw ADR/security changes in dependency order
   on a dedicated integration branch with owner approval. Do not merge
   all stacked drafts blindly. Preserve race/OBS/NOVA, and reconcile
   divergent #43/#46 changes on the common #42 base. Verify migrations
   on a copied database; never destroy the owner's data.
3. Complete remaining QR-010 lifecycle tests (initial real authorization passed),
   correct the header status, QR-011 runtime and durable event receipts
   (same transaction as side effects), then QR-012 bot, QR-013 presence.
   Use actual verified IDs, account role separation, command cooldowns,
   subscription state ordering, overlap-safe presence and pause semantics.
   Keep real economy disabled until reviewed. Presence is estimated.
4. Finish QR-033/034 real chat voting, coin OBS source and demo isolation.
   Test !cara/!cruz, majority payout, tie, duplicate, cutoff, cap, cancellation,
   reconnect and crash. Build a full integrated unsigned Windows preview.
5. QR-009 official draw recovery/prize delivery and QR-007 publication
   gate are required before any real giveaway. In parallel finish QR-015
   review and QR-027/028 quiz UI, chat, overlay, private bank/history.
   Podium remains 6/4/2 tickets, subject to earning gate.
6. QR-019 customization, QR-020 backup/export/privacy, FPS/stress and
   recovery, signed release planning. Ship Hangar, Sound Director, extra
   race scenarios, replay and OBS theme editor are proposed extensions;
   assign distinct IDs rather than reusing QR-020. Owner approval first.
   Review platform/legal rules; paid advantages off by default.

## 5. Handoff sources

- QR-006: PR #38, packages/giveaway-verifier/README.md.
- QR-008: feature/chatgpt/QR-008-statistical-tests,
  docs/handoff/2026-12-02-chatgpt-QR-008.md.
- QR-014: feature/chatgpt/QR-014-security-review,
  docs/security/threat-model.md and docs/handoff/2026-12-02-chatgpt-QR-014.md.
- QR-010: feature/chatgpt/QR-010-twitch-auth,
  docs/handoff/2026-12-02-chatgpt-QR-010.md.
- QR-010 preview: feature/chatgpt/QR-010-twitch-preview,
  docs/handoff/2026-12-04-chatgpt-QR-010-preview.md.
- QR-011: feature/chatgpt/QR-011-eventsub,
  docs/handoff/2026-12-04-chatgpt-QR-011.md.
- QR-033/034: feature/chatgpt/QR-033-034-reward-controls-coin,
  docs/handoff/2026-12-06-chatgpt-QR-033-034.md.
- Authoritative COORDINATION.md and issue comments.

No Claude branches modified; no merges to develop/main. No real Twitch
authorization by ChatGPT, no real event rewards or official giveaway.
CI is the available execution evidence, not a full local checkout or
independent Windows UI run. Report actual tests, failures, PR/commit IDs
and remaining blockers when resuming.
