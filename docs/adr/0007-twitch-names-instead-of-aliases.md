# ADR-0007: Twitch account names instead of public aliases

- Status: Accepted — owner decision, 2026-12-01 21:21 Europe/Madrid ("Quita los alias por completo y usa los nombres de las cuentas de Twitch de los espectadores"). Supersedes the "aliases" decision in AGENTS.md and the alias parts of ADR-0005 §Types.
- Task: QR-030.

## Decision

1. **No aliases anywhere.** The `users.alias` column, its UNIQUE index, immutability trigger and the alias salt are removed (migration `0004_twitch_names_and_fair_draw`).
2. **Public participant name = Twitch login** (lowercase, `[a-z0-9_]{1,25}`) captured at lock time into the immutable snapshot. The game, overlays, quiz and chat show the Twitch **display name**.
3. **Twitch user IDs stay private**; they remain the internal key.
4. **Stale names after a Twitch rename:** if two snapshot participants share a login, `lockWithSnapshot` fails closed and asks to refresh names (Phase 4 syncs logins from Helix).
5. **Protocol impact (ADR-0005):**
   - Algorithm `QR-DRAW-V1`, HMAC framing, snapshot bytes (`QR-SNAPSHOT-V1`, `name<TAB>weight\n`, ASCII-byte order) and all 10 shared vectors are **unchanged**.
   - The generic name rule becomes `^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$` (ASCII, no TAB/LF), which covers Twitch logins and the `PILOT-n` fixture names.
   - **Envelope and manifest schema v2:** `participants: [{ name, weight }]`, `winnerName`; manifest adds `participantIdentity: "twitch-login"`. Verifiers must reject schema `"1"` envelopes produced by an implementation after this change, and should accept v2 only.

## Consequences

- Viewers can find themselves in the published list immediately (no `!alias` lookup needed).
- Published lists (GitHub/Discord) contain Twitch logins and ticket counts and cannot be fully withdrawn later; the official rules must state this so participants know before taking part. GDPR deletion requests can anonymise our database but not third-party copies of already published draws.
- QR-006 (ChatGPT) must implement envelope v2; the real rehearsal envelope fixture is v2.
