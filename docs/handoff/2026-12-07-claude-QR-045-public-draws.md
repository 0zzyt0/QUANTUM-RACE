# Handoff — QR-045 automatic publication to QUANTUM-RACE-PUBLIC-DRAWS (Claude, 2026-12-07)

Implements the ADR-0017 owner addendum (automatic durable publication) and closes
the code side of QR-043 review items S1/S2. See ADR-0017 "Implementation notes —
QR-045" for design and evidence limits.

## What changed

| Area                                                                                  | Files                                                                                                                                 |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Engine: what to publish, evidence checks, deadlines, result record                    | `packages/giveaway-engine/src/public-record.ts`, `chat-publication.ts` (announcements)                                                |
| DB                                                                                    | `giveaway_publications.evidence_json` — migration `0010_public_draw_evidence`                                                         |
| Publisher (GitHub Contents API, create-only, anonymous read-back) + sealed credential | `apps/desktop/src/main/public-draws.ts`                                                                                               |
| Autopilot: publish due file → lock → commit → announce                                | `apps/desktop/src/main/simple-giveaway.ts`, `index.ts`                                                                                |
| IPC (`publicDraws.info/configure/check/clear`; configure/clear sensitive)             | `shared/ipc.ts`, `ipc-security.ts`                                                                                                    |
| UI: set-up card (production, not configured), Transparency form, public record link   | `pages/giveaway/PublicRepoSetup.tsx`, `SimpleGiveaway.tsx`, `Dashboard.tsx`                                                           |
| Locales ES/EN                                                                         | `gw.public.*`, `gw.chat.*`, `confirm.publicDraws*`, errors                                                                            |
| Tests                                                                                 | `tests/integration/public-draws.test.ts` (new), `tests/helpers/repo.ts` (fake GitHub + fake publisher), simple-giveaway tests updated |

Visual design and the three-action flow are unchanged (owner validation preserved).

## Tests (actual results, this machine)

- `pnpm typecheck` ✅, `pnpm lint` ✅, `pnpm format:check` ✅
- `pnpm test`: **39 files, 500 passed, 1 skipped**
- `pnpm build` ✅, `check-main-bundle` ✅, startup smoke ✅, coin+banner browser smoke ✅, verifier on the real-demo envelope ✅

New coverage: token format, repo not found / private / archived / no write /
identity changed / offline; create-only upload, idempotent retry, conflict,
anonymous read-back, corrupted read-back; no secure storage → nothing stored;
token never in `info()` or on disk in clear; evidence with wrong SHA / path / URL,
late provider time, out-of-order times, `demo-local` in production, real URL in
DEMO; full production lifecycle (nothing secret before the reveal, verification
bytes = envelope, result with reserves, result announcement, no private data);
cancellation record; DEMO never calls publisher or chat.

## Not done / limits

- **Not tested against the real GitHub** (no credential here). The owner must
  create the repo and token (below), then press "Comprobar" in Transparency.
- Redraw lineage files (ADR-0016 §4) are not published yet: the redraw itself is
  the next task (prize management + redraw).
- Evidence limits are documented in ADR-0017 (GitHub is a trusted third party;
  owner controls the repo).
- Official draws remain disabled in code.

## Review G1–G7 (2026-12-07)

Addressed on `feature/claude/QR-045-review-fixes`; see
`docs/reviews/2026-12-07-claude-QR-045-review-response.md`. Adds independent
RFC 3161 timestamps (DigiCert/Sectigo/GlobalSign), strict evidence with one
destination per draw, fences before every external write, outbox for older
draws, stage-correct announcements, atomic credential storage with a real
write probe, bounded reads and `receipts.json`.

## Owner set-up

1. Create a **public** repository `0zzyt0/QUANTUM-RACE-PUBLIC-DRAWS` with a README (so `main` exists).
2. GitHub → Settings → Developer settings → Fine-grained tokens → new token:
   _Only select repositories_ → that repo; _Repository permissions → Contents: Read and write_ (nothing else). Choose an expiry.
3. App (production mode) → Sorteo → Transparencia → paste owner, repo and token → confirm. The token is stored sealed by Windows and never shown again. The app checks real write access with a harmless probe on the README (nothing changes) and warns if the token can write to other repositories.
4. The PC needs outbound HTTP to the timestamp services (timestamp.digicert.com, timestamp.sectigo.com, timestamp.globalsign.com).

## For the reviewer (ChatGPT)

Please review ADR-0017 implementation notes, `public-record.ts` deadline/evidence
checks and `public-draws.ts` (destination re-verification, create-only, read-back).
