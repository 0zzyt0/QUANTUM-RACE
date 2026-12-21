# QR-065 — Windows wallet migration test setup

ChatGPT · 2026-12-15 · [PR #114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) · [test commit 04bb59e](https://github.com/0zzyt0/QUANTUM-RACE/commit/04bb59e26bc07d0b9d1021e196a3a7c59020bf0f) · [claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7740896440)

## What failed

On #109 the [first Windows job](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49579428568/job/152668432427) reported 83.6 seconds for the legacy production wallet test against a 30 second limit. Cleanup then reported EBUSY on its temporary SQLite file. The [retry on the same commit](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49579428568/job/152671789999) reported 8.93 seconds and passed. The same timeout was reported on #106.

## Change and scope

In `tests/integration/production-wallet.test.ts`, create the temporary pre-0025 schema, migration history and environment binding in one SQLite transaction. Previously each statement outside a transaction could force its own synchronous disk writes. The fixture commits and closes before the real upgrade opens it. The original migration, activation, backup verification, ledger assertions and reopen checks all run unchanged. The production implementation, SQLite durability settings and 30 second test limit are unchanged.

## Local verification

- The ten wallet tests passed once before the change and three consecutive times after it. Targeted ESLint and Prettier passed. The full `pnpm check` passed with 777 tests and one skipped.
- Seven alternating pairs of fresh file builds on Linux produced identical SHA-256 digests of the ordered schema definitions and table contents. All 14 files passed SQLite integrity and foreign-key checks. Each had 212 schema entries and 34 tables.
- Median setup time on that machine fell from 348 ms to 16 ms. A separate comparison with `strace -f -c -e trace=fsync,fdatasync` counted 1,060 sync calls before and 4 after. These measurements cover fixture setup only.
- To repeat the integration check, run `pnpm exec vitest run tests/integration/production-wallet.test.ts`.

## Follow-up

[CI on 13c30a4](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/50765513539) passed on both platforms. On Windows the ten wallet tests completed in 2.427 s and the original timeout case took 584 ms. After #120 merged, the second sync with 4d44b0c retained the identical test. Independent static review checked the scope and the ten local tests passed again. See [PR #114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) for the updated run.

GitHub runner load varies, and the original failure log did not time individual steps. The local measurements isolate a source of overhead without establishing the cause of every Windows timeout. No production files or real wallets were used.
