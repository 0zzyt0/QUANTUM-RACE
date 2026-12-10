# Handoff — QR-010 Twitch Connection Center

2026-12-04 — ChatGPT. Owner requested continued work while Claude is unavailable.
This branch, feature/chatgpt/QR-010-twitch-preview, is based on the QR-014 security
preview (a46974f), which includes QR-016/017/018 and the QR-021 lockfile correction.
It preserves the owner's tested cinematic features. No Claude branches changed.
The original QR-010 core branch and PR #41 are retained for independent review;
the vault lint failure was corrected there and ported here.

## Implemented

- Spanish and English Twitch connection page, route and IPC DTOs.
- Public Client ID and separate expected bot login, with native confirmation
  for configuration, connection, disconnect and reset. Owner channel is 0zzyt0.
- Main-process-only role sessions and encrypted credential files, no client
  secret, plaintext token fallback, or token/refresh/device secret in IPC.
- Fixed official Twitch activation URL constructed from the public user code,
  polling/expiry/backoff, startup validation and maintenance timer, serialized
  role/session operations and single-instance lock.
- Connection page reports validated authorization, not stream status.
  OAuth is independent of demo/production data; neither mode accrues rewards.
- Existing mock OAuth tests, locale parity tests and normal CI; no actual
  account credentials or live authorization were used.

## Review and real-account test

1. Confirm Device Code Grant public app registration and exact scopes against
   https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/ and
   https://dev.twitch.tv/docs/authentication/validate-tokens/.
2. Register a Public app, supply only its public Client ID in the UI and the
   separate bot login. Use Twitch activation in the browser. Confirm expected
   account, successful validation, wrong-account rejection, disconnect,
   restart/restore and expiry. Never put tokens or client secrets in GitHub.
3. Test DPAPI/secure keyring failure, storage failure, revoke failure, restart
   with expired or revoked token, timer cancellation and multiple instances.
   Expired tokens at startup currently require reconnect if validation fails.
   Current expiry policy favors fail-closed behavior; reconcile Helix 401
   handling with Twitch guidance before QR-011.
4. Check Race Director, OBS sources and real NOVA voice in the new preview.
   QR-006/008 remain separate reviewed-by-CI branches, not integrated here.
5. Next: QR-011 EventSub, QR-012 chat bot, QR-013 presence, with deduplication
   and no stale or overlapping rewards. Add stable account ID binding and
   trusted identity change/recovery policy before production.

## Status

CI requested, results not yet confirmed at the time of this note.
QR-010 remains IN_PROGRESS until live smoke test and cross-review. QR-014
other findings, QR-007 publication gate and QR-009 recovery remain open.
No official giveaways, no merges to develop/main. Do not treat this as a
production-ready Twitch integration.
