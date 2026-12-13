# ADR-0006: Draw engine implementation of ADR-0005 v1 (QR-005)

- Status: Accepted (2026-12-01, claude). ADR-0005 v1 approved by the owner on 2026-12-01 21:02 Europe/Madrid ("Continúa con el protocolo, tienes mi aprobación").
- Independent verifier (QR-006) remains ChatGPT's; it must not import `@quantum-race/giveaway-engine`.

## Decisions

1. **Package** `@quantum-race/giveaway-engine`: pure core (`canonical`, `beacon`, `select`, `envelope`) + DB lifecycle (`lifecycle`). BigInt everywhere; no floats; `Math.random` banned.
2. **Beacon verification is built in.** `verifyBeacon` checks the pinned quicknet chain (cross-checked against the official `/info` endpoint on 2026-12-01), the exact committed round, `randomness == SHA-256(signature)` and the BLS signature (`@noble/curves` bls12-381 short signatures, RFC 9380 DST `BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_`, message `SHA-256(U64BE(round))`). `finalizeDraw` only accepts the branded `VerifiedBeacon` type. `fetchVerifiedBeacon` queries api.drand.sh, api2.drand.sh and drand.cloudflare.com for the SAME round; no fallback round.
3. **Lifecycle & DB guards** (migrations 0004/0005), all rows immutable:
   - `precommitDraw` while OPEN and before the cutoff → `giveaway_commitments` (seed sealed by a `SeedVault`, manifest canonical JSON + hash, target round). Trigger: insert only while OPEN.
   - `lockWithSnapshot` at/after the cutoff and before the round release: reconcile + OPEN→ENTRIES_LOCKED + snapshot entries + `giveaway_snapshots` in ONE transaction. Triggers: insert only while ENTRIES_LOCKED; entries only before the snapshot row exists.
   - `confirmPublications` (owner pastes https URLs) before the round release → `giveaway_publications` + DRAW_COMMITTED.
   - `finalizeDraw` after the release with the verified beacon → recompute snapshot from entries, check seed vs commitment (constant-time), draw, self-check the envelope, store `giveaway_draws` + DRAW_FINALIZED. Trigger: insert only while DRAW_COMMITTED. Idempotent: a second call returns the stored result (crash/refresh/replay never redraws).
4. **Seed at rest:** Electron `safeStorage` (Windows DPAPI). Production refuses to commit if OS encryption is unavailable; the demo database may use an explicitly labelled `demo-plain:` encoding.
5. **Payment-linked disclosure (ADR-0002):** the manifest includes `paidAdvantages` for the season so far; switches cannot be toggled once the open season has a commitment; the lock audit entry records the flags for the whole season.
6. **Draw ID:** `qr-YYYY-MM-s<seasonId>` (+ `-demo` in the demo database).

## Evidence

- Shared ADR vectors (ChatGPT, Python) reproduced byte-for-byte by the engine; real quicknet rounds 1000 and 5000000 verified; forged signature/randomness/round/chain rejected.
- Live rehearsal 2026-12-01 (`pnpm rehearse:draw`): round 34450933, 50 pilots / 390 tickets, winner `POLARIS-JNHGQ8` (96 tickets), replay identical. After ADR-0007 (Twitch names, envelope v2) the rehearsal was repeated live: round 34451170, 50 pilots / 309 tickets, winner `voidcutlass27` (20 tickets). That envelope is `tests/fixtures/draw-v1-real-demo-envelope.json` (demo data, real signed beacon), re-verified by an independent script.
