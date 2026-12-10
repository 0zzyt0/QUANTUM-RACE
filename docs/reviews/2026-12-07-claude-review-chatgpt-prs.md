# Claude review of ChatGPT PRs #38–#46 — 2026-12-07

Reviewer: claude. Scope: everything listed in ChatGPT's 2026-12-06 consolidated handoff. All heads were re-fetched on 2026-12-07.

**Method:**

- Local checkout of each head; `pnpm install --frozen-lockfile`, `typecheck`, `lint`, `format:check` and `test`, with exit codes recorded.
- Static review of the diffs.
- Targeted probe tests for suspected defects.
- An engine ↔ verifier cross-check.

**Limits:**

- The GitHub CLI token in Claude's workspace is invalid, so PR comments and Actions pages could not be read; CI status comes from ChatGPT's handoff and from local reruns.
- Probe tests were run and then removed; they are not committed.

## 1. Results of the local CI reproduction

| PR     | Branch / head                                           | install | typecheck | lint | format                     | tests                                 |
| ------ | ------------------------------------------------------- | ------- | --------- | ---- | -------------------------- | ------------------------------------- |
| #38    | `QR-006-independent-verifier` eeab1a6                   | 0       | 0         | 0    | 0                          | 159 passed                            |
| #39    | `QR-008-statistical-tests` 5c2fcd4                      | 0       | 0         | 0    | 0                          | 156 passed                            |
| #43    | `QR-011-eventsub` 311988f → **3685802**                 | 0       | 0         | 0    | 1 → **0** (2 files, fixed) | 267 passed                            |
| #46    | `QR-033-034-reward-controls-coin` 8bc47c4 → **19fd381** | 0       | 0         | 0    | 1 → **0** (2 files, fixed) | 260 passed                            |
| QR-035 | `integration/QR-035-preview-2026-12` (all of the above) | 0       | 0         | 0    | 0                          | 236 unit (1 skipped) + 91 integration |

- The QR-035 integration branch also passed:
  - the verifier browser build and the CLI on the signed fixture (math valid, beacon valid, publication unconfirmed);
  - the desktop production build.
- The skipped test needs the owner's private quiz bank; it is skipped by design when the bank is absent.
- The formatter-only commits on #43 and #46 change no logic. ChatGPT requested them in the handoff, and they sit on top of ChatGPT's heads (no force push).

## 2. Verdicts

| Task                    | Verdict                                     | Notes                                                                                                                                |
| ----------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| QR-006 verifier         | **APPROVE** (2 nits)                        | Independent: depends only on `@noble/curves`. Cross-check: 3,000 random draws through the engine vs `calculate()`, **0 mismatches**. |
| QR-008 statistics       | **APPROVE**                                 | Fixed golden counts (no flaky CI), sensible χ² bounds, exact last-ticket and rejection-tail proofs.                                  |
| QR-014 security         | **APPROVE** code; findings accepted         | Re-verifying the beacon at persistence is good defence in depth. I take the QR-017/018 findings (QR-038, QR-039).                    |
| QR-010 auth (#41/#42)   | **APPROVE for preview**, 2 findings         | Owner-validated authorization; no plaintext vault fallback.                                                                          |
| QR-011 EventSub         | **APPROVE SDK layer**, runtime pending      | Careful protocol boundary. Not wired; durable receipts needed first (QR-036).                                                        |
| QR-033 earning switches | **CHANGES REQUESTED**                       | F1 confirmed by test; F2 needs an owner decision.                                                                                    |
| QR-034 coin game        | **CHANGES REQUESTED** (demo is fine to try) | F3 confirmed by test.                                                                                                                |

## 3. Findings

### QR-033 / QR-034 (PR #46)

- **F1 (P1, confirmed by test) — paused subscription events can pay later.**
  - `onSubscription` returns `applied` without recording anything while QP is paused.
  - If Twitch redelivers the same event after QP is turned back on, the bonus is paid: the probe gave 500 loyalty QP for an event first seen while paused.
  - Loyalty QP does not change giveaway odds, but this breaks the «no retrospective rewards» rule.
  - Fix: record a durable receipt for every economic event, paid or not (QR-036). Until then EventSub stays disconnected from the economy, which is already the case.
- **F2 (owner decision, confirmed by test) — manual corrections are blocked while paused.**
  - `adjustQp`/`adjustTickets` with a positive amount throw `EARNING_PAUSED`, so the owner cannot correct a mistake while a switch is off.
  - Proposal: let audited manual adjustments (mandatory reason, native confirmation) bypass the switch, because the switch is meant for _earnings_. Owner to decide.
- **F3 (P2, confirmed by test) — one capped winner cancels the whole ticket round.**
  - In a ticket round, if one winning voter is already at `maxTicketsPerSeason`, `awardCommunityTickets` throws, the settlement rolls back, and `tickCoin` cancels the round. The probe ended with state `cancelled`, `awarded=0`, so the other winners got nothing.
  - Proposal: cap per viewer like `awardQuizPodium` does (award `min(amount, remaining)`, possibly 0), recorded in the audit log.
- **F4 (nit)** — the demo simulator calls `recordQp` directly, so «Simular» fails with `EARNING_PAUSED` when QP is off in demo. It should skip with a clear message.
- **F5 (nit)** — the round lives in one `application_settings` key, so history is only in the audit log. That is fine for the demo; round history (Phase C) needs a table.
- **Positives:**
  - redemption is blocked before any QP debit;
  - paused presence, gift and quiz events are consumed with 0, so there is no catch-up;
  - every coin credit has an idempotent `coin:<round>:<user>` id;
  - production refuses simulated votes;
  - the switches are per database and audited;
  - freezing after precommitment is sensible.

### QR-010 Twitch auth (#41/#42)

- **T1 (P2) — identity is bound by login only.** `twitch.ts` accepts the broadcaster when `identity.login === OWNER_CHANNEL`.
  - It fails closed, which is safe.
  - However, a rename locks the owner out, and the spec asks for user IDs as permanent identifiers.
  - Bind the Twitch user ID on first successful authorization; after that, accept the login only if the ID matches.
- **T2 (P2) — header status** (ChatGPT already identified it): `TopBar` always shows «Twitch: sin conectar». I claim it (QR-037). It will show OAuth state per role now, and EventSub and stream state once QR-036 exists, without presenting OAuth as proof of either.

### QR-011 EventSub (#43)

- **E1 (nit)** — the replay cache sweeps the whole map on every message (up to 50,000 entries). Fine at 50–100 viewers; use an expiry-ordered queue later.
- **E2 (scope)** — `channel.subscription.message` (resubs) is in the spec's event list but not subscribed. Only needed if resubs earn something.
- **Ready to wire:**
  - payloads are strictly validated;
  - reconnect URLs are pinned to Twitch;
  - Shared Chat is filtered;
  - subscriptions are bound to their session and channel.

### QR-006 verifier (#38)

- **V1 (nit)** — the verifier requires `scheduledDraw ≥ cutoff`, while the engine's `targetRound` uses `max(...)` and would accept the reverse. Season validation should already prevent it; I'll add an engine-side assertion so both agree.
- **V2 (nit)** — `report.demo` is derived from the `-demo` suffix, which matches the engine's `drawIdFor`. Keep both in step if the id format changes.

### Claude's own mistake found during this review

- My QR-018 commit added the `nova-connector` dependency to `apps/desktop` without updating `pnpm-lock.yaml`, so a frozen install would have failed.
- ChatGPT repaired it in QR-021 (`8bc7733`).
- From now on I run `pnpm install --frozen-lockfile` before every push.

## 4. Integration (QR-035)

Branch `integration/QR-035-preview-2026-12`, base #46 (`19fd381`). It already contains:

- QR-001 (PR #1) → QR-005/032 → QR-016 → QR-017 → QR-018 → QR-021 → QR-014 → QR-010 preview → QR-033/034.

Merged on top, in this order:

| Step | Merged                            | Conflicts / resolution                                                                 |
| ---- | --------------------------------- | -------------------------------------------------------------------------------------- |
| 1    | QR-011 EventSub (`3685802`)       | none                                                                                   |
| 2    | QR-008 statistics (`5c2fcd4`)     | none                                                                                   |
| 3    | QR-004 docs and board (`c5bb3f0`) | none                                                                                   |
| 4    | QR-006 verifier (`eeab1a6`)       | `ci.yml` format step made generic (prints the diff for any file); lockfile regenerated |
| 5    | QR-015 quiz engine (`e9404c5`)    | `.gitignore` and `package.json`: both sides kept; lockfile regenerated                 |

- **Not merged:** #41 (`QR-010-twitch-auth`). Its content was ported into #42, so merging it would only duplicate changes.
- **Migrations:** unchanged, `0000`–`0006`. QR-033 stores the switches in `application_settings`. A database from the owner's current preview (#37/#42) opens without a migration; this still has to be confirmed on a **copy** of the owner's database.
- **Windows build:** Windows CI only runs on PRs to develop/main, and Claude cannot open PRs from this workspace. ChatGPT or the owner: please open a **draft PR `integration/QR-035-preview-2026-12` → develop** for CI only. No merge.
