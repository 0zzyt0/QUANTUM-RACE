# QR-065 — Legacy database isolation rehearsal

Tested locally on Linux with Node 22.24.0 and pnpm 10.28.0. Base [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) at f82370d. Local fix e51a19b on `fix/chatgpt/QR-065-migration-isolation`.

## Finding and change

A synthetic production database from 8e168d3 had migrations 0000 through 0021. Requesting DEMO access on f82370d rejected it only after backup and migrations 0022 through 0024. The file then contained 25 migration records.

`packages/database/src/connection.ts` now validates the existing environment before enabling WAL, preparing the migration journal or making a backup. It checks again after migrations. The same wrong-mode attempt left all 22 migration records unchanged.

## Repeatable checks

Run `pnpm exec vitest run tests/integration/database.test.ts`. The two legacy fixtures use the embedded SQL up to 0021. Both wrong-mode cases failed before the patch. They now reject the request with the corresponding domain error, preserve DELETE journal mode and create neither a backup nor a wallet table. Reopening in the correct mode creates a backup and applies the wallet migration. A separate malformed-binding fixture must produce an integrity error.

## Additional on-disk rehearsal

Created synthetic files with 8e168d3 using two viewers, ticket balances of 7 and 13, and separate giveaway and loyalty QP. Opened each file with the new loader and used the application services. Only the fixtures labeled production used the production environment flag. No user data or live connections were involved.

| Fixture                           | Observed outcome                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| Open, no commitment               | Explicit migration credited 7 and 13 tickets. A second request was refused.           |
| Cancelled                         | Rejected a stale preview digest, paid the correct recipients once and refused replay. |
| Carried to January                | December had zero outstanding tickets. January recovery credited 7 and 13 once.       |
| Production                        | Both DEMO recovery paths were refused. Wallet balances stayed zero.                   |
| Inconsistent materialized balance | The transaction rolled back, leaving the season open and both wallets empty.          |
| Wrong mode                        | Refused before migrations. The old loader still saw 22 migration records.             |

For the five same-mode cases, the old loader opened a copy of the pre-migration backup. Historical QP and ticket transactions and balances matched the originals. After restart the new loader reported no pending migrations, the expected wallet balances, a valid audit chain and no foreign key errors.

## Validation

- Local Linux `pnpm check` passed on the completed patch. TypeScript and ESLint passed. All 57 test files passed with 626 tests passing and one skipped, including all 13 database lifecycle and audit tests passing.
- Desktop build and `node scripts/check-main-bundle.mjs` passed. No Linux GUI or Windows installer smoke test was performed.
- The initial full run overlapped the patch and build. It reported three database failures and a leaderboard timeout. The final run passed without changing test timeouts.

## Scope

The isolation fix received a local cross-agent review. The review did not cover the full wallet rollout. The existing Windows artifact was built before this change. Windows testing, owner acceptance and a broader review remain pending. No remote branch, installer, live database or production setting was changed.
