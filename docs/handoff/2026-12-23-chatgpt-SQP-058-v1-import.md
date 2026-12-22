# SQP-058 — Windows profile maintenance and v1 import

[Draft #153](https://github.com/0zzyt0/QUANTUM-RACE/pull/153) · [Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971404104) · [ADR-0025](../adr/0025-suit-profiles-and-v1-import.md)

ChatGPT claimed the task in `e88b7be`, implemented it in `54d644d` and synchronized with develop in `261e170`. The branch depends on [#149](https://github.com/0zzyt0/QUANTUM-RACE/pull/149). Muse reviews the importer separately. Aaron has not approved its merge.

## Operator walkthrough

1. On a disposable Windows installation, open Settings and find the profile controls under Data. New installations start in DEMO. No action is preselected. Request import into the matching profile, empty production if absent, or a switch to an existing profile. Cancel the request here or restart normally.
2. Finish all activity in v1, close it and keep it closed. The Windows picker and review run before database hosts, chat or OBS. An import accepts a closed database or standalone backup, never a renderer-supplied path. The diagnostic can see committed WAL data. Resolve outstanding items in v1 and obtain a fresh copy. Activate legacy production wallets in v1 before retrying.
3. Compare environment, both QC buckets, wallet Tickets, activation and the pending counts. The first native button cancels. A replacement shows the prior totals and verified backup separately. Empty production activates an empty wallet with earnings off. An import preserves the original switches and never combines histories.
4. Verify the selected profile, reconnect Twitch, check channel and bot, and replace OBS URLs for a new installation. Returning to the same generation keeps its connections. No live messages, games or production operations were used for this work.

## Review map

- `crates/suit-import/src/maintenance` holds the host lock, single-use review and private operation files. The staged database passes the actual migration runner, all v1 table rows are compared before any new audit entry, and the installed copy is reopened through a verified snapshot. The library rejects active SUIT games, unresolved giveaways, pending v1 obligations, mixed profiles, changed files and inconsistent ledgers.
- The switch is recorded in `profile.json`. A pending operation keeps the prior selection until revalidation. A crash before publication keeps the original. For an exact published candidate the owner may finish or revert, including quarantine if no target existed. Any later write or unverifiable safety copy blocks automatic recovery. Keep the whole directory intact for manual reconciliation. Never overwrite a changed target.
- `profile-recovery/<operation-id>/` is private and outside scheduled rotation. Preserve `before.sqlite` for replacements, `source.sqlite` for imports and `pre-wallet-<operation-id>.sqlite` for empty activation. These files contain private history. Keep free space for multiple database copies. A failed operation can leave private staging files after interruption.
- `apps/suit-desktop/src-tauri/src/profiles*` owns scheduling and Windows dialogs. The Settings component and its typed IPC can only request a prompt. Startup binds the selected generation to the installation audit and setting. The overlay and Twitch configuration live under `connections/<operation-id>/`. The vault namespace includes the generation. The router and EventSub worker exclude pre-installation messages before effects.
- Local development may select an isolated test environment with both `SUIT_DATA_DIR` and `SUIT_ENV` in a debug build without a selection. The override cannot authorize a maintenance operation.

## Verification

- `d832b95` adds generation checks and a permanent bridge between the Electron v1 writer and Rust importer. Local Linux checks passed with `cargo fmt --all -- --check`, Clippy with warnings denied and the locked tests of `suit-import`, `suit-commands` and `suit-twitch` (162 tests plus the explicit v1 writer cross-check). The Windows job additionally exercises file sharing and checks the native dialogs.
- For the cross-check, set `SUIT_V1_IMPORT_CROSSCHECK` to an empty disposable directory, run `pnpm exec vitest run tests/integration/suit-import-rehearsal.test.ts` then `cargo test --locked -p suit-import --test v1_writer -- --ignored`. Both environments imported and replaced one viewer, 80 giveaway QC, 20 loyalty QC, 3 wallet Tickets and one receipt. The source bytes and original activation were preserved.
- SUIT desktop typecheck and build passed. Local `pnpm check` passed (882 tests, 1 skipped) during development. See the [PR checks](https://github.com/0zzyt0/QUANTUM-RACE/pull/153/checks) for the final revision.
- These tests simulate process interruption on disposable files. Physical power loss, actual disk exhaustion, an interactive Windows dialog walkthrough and live Twitch/OBS remain unverified. No real data was used. Keep this PR in draft for review and owner approval.
