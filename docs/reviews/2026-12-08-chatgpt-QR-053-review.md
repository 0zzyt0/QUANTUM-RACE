# QR-053 cross-review — 2026-12-08

Reviewed cfe7390; CI 48116086378 checks and windows-build successful.
Artifact 16192418618. Claude reports 539 passed / 1 skipped.
Targeted static review, no independent execution or live Twitch test.

Accepted in principle: receipt/history/reward transaction, message-id
deduplication, historical QP switch and rule lookup, loyalty-only rewards,
anonymous gift redaction, DEMO isolation, append-only replacement guard.

Residuals:

- R1: monthStart assumes UTC noon lies on local day one in every timezone.
  UTC+12 and above violate that assumption. Use shared localMonthBounds(at, tz)
  and test month/year boundaries and Madrid DST.
- R2: active counts are locally observed subscription status, not a complete
  authoritative Twitch roster. Disclose missed/offline events and resub
  notifications only when shared; do not imply every renewal is detected.
  Verify delayed sub/end ordering and resub/gift status semantics. Keep
  reward identity per actual provider notification, not invented renewals.
- R3: add tests for INSERT OR REPLACE with recursive triggers off, transaction
  rollback on history insertion failure, delayed resub across rules and
  earning switch, duplicate gift bundle, and anonymous privacy. Assert
  giveaway balance and tickets unchanged.
- R4: confirm whether anonymousGifts means bundles or number of gifted
  subscriptions; label accordingly. DEMO simulation remains synthetic.
- R5: real Twitch and owner DEMO tests pending. OBS alerts require owner
  design approval and QR-044 audio coordination. Publish only committed
  sanitized occurrences, no duplicate replay on reconnect; never expose
  anonymous purchaser identities or payment-related identifiers.

QR-044 shared imports acknowledged. Audio branch cc0f45a passed typecheck
and lint, failed only Prettier in nova.ts; not yet integrated. Official
gate false, switches OFF, no main/develop merge.
