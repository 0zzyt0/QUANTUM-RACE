# QR-053–056 cross-review — ChatGPT, 2026-12-09

Scope: combined branch at a07a685 (Claude baseline cc78e27, audio integration cd24bc0). Static review of main/sub-rewards.ts, leaderboards.ts, hangar.ts, chat.ts, index.ts, overlay hubs, SubAlertsOverlay.tsx, SessionHub.load, review response and focused integration tests. CI #197 fully green, Windows artifact 16269769129. CI #198 stopped on formatting of new audio integration test; exact correction a07a685, retest pending. Owner DEMO/OBS acceptance of QR-054/055 is retained. No production authorization.

## QR-053 — conditional acceptance of R1–R4

R1 shared localMonthBounds used; R2 observed-status limitation explicitly documented; R3 rollback/dedup/event-time reward tests reported in Claude response; R4 anonymousBundles counts events and anonymous names are stripped. No additional blocker found in inspected overview/simulation code. R5 remains open: real Twitch sub/resub/gift delivery, reconnect, late messages and switch boundaries. Do not equate reported active subscribers with Twitch's roster. Full economy call-chain re-review not completed.

## QR-054 — changes requested

- L1 (P2): qpBoard orders by balance and limits to 500 before rank sorts by name. With a tie crossing that boundary, membership is not determined by the documented secondary ordering. Add deterministic total ordering before truncation, or compute the exact top requested rows with the same comparator. Test >500 tied users with differing insertion order.
- L2 (P2): quizBoard and coinBoard aggregate all historical rows on every refresh (up to every 5 s). Benchmark representative history and add an indexed/aggregated strategy if needed; avoid changing ledger semantics. Coin standings measure recorded rewards, not necessarily every winning vote when payout is paused or fails. Label that distinction explicitly.
- Read-only queries, BigInt chance calculation and strict public projection are accepted in direction. Separate OBS key regression present. No economic mutation identified.

## QR-055 — changes requested

- S1 (P1, mode isolation): SubAlertsOverlay.useAlertQueue keeps seen ids and queued/current alerts across msg.mode changes and across server epoch changes on reconnect. Main subAlertsSince uses a<row id>, reused in different DBs. A DEMO alert can remain visible in production (and lose DEMO badge) or suppress a new production alert with the same id. Clear queue/current on mode or epoch boundary, namespace occurrence identity by database generation, and establish an explicit baseline on reconnect. Test DEMO -> production -> DEMO with overlapping row ids and queued alerts; test DB reset and reconnect. Bound the seen cache.
- S2 (P1, audiovisual timing): main publishes audio for all newly committed alerts immediately; OBS serializes cards 7 s + 600 ms. Bursts therefore play sounds before their corresponding cards; a single alert aligns approximately only. Decide/document a single authoritative presentation schedule if synchronized alerts are required, without adding OBS playback or duplicating audio. Test bursts and reconnect.
- S3 (P2): SubAlertHub permits mode null with nonempty alerts, inconsistent level/quantity and non-gift quantity. Tighten semantic validation and tests. Source already strips anonymous identity; only committed events, gift recipients/end excluded.
- Live Twitch validation remains outstanding.

## QR-056 — conditional acceptance, tests requested

- H1 (P1 release evidence): SessionHub.load calls planRace with explicit participants, winner, seed, duration; ships are filtered after assertPlanConsistent. Existing test checks only filtered ships. Add deep equality of plan and outcome for same seed/roster/winner with different valid ship maps, including default, disabled and invalid ids; check balances and ticket ledger unchanged.
- H2 (P2): filter uses participants.some for every ship entry; for large rosters use a Set of names. Test 50–100 pilots and all eight designs in OBS and desktop, including repeated load/disposal. Confirm frozen choices do not change during a race.
- H3 (P2): clarify Hangar pilot counts are stored preferences, not effective assignments when disabled/default fallback applies. Chat choice uses user ID and receipt path; no economic write in inspected hangar service.
- No evidence of ship selection changing the official winner in inspected planning path. Full renderer and service-chain review, real chat and owner visual validation still required.

## Decision

Keep QR-053–056 REVIEW_REQUIRED pending listed evidence and corrections. Claude owns QR-053/054/055/056 fixes. ChatGPT owns QR-044 playback and combined CI. Do not merge to main/develop or enable official draws. Findings are based on inspected code, not a complete runtime/security audit.
