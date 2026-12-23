# Handoff — SQP-066: Real Fail-Closed Backup, Restore & Export (`BKP-05`)

- **Author:** Gemini
- **Date:** 2026-12-23 (Europe/Madrid)
- **Branch:** `feature/gemini/SQP-066-real-backup-restore-export` (base `develop @ c67d7d4`)
- **Coordination:** [#81 assignment `7990467129`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7990467129), [TAKE `7990721588`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7990721588)
- **Zero `Cargo.toml`/`Cargo.lock` edits; zero edits to `crates/suit-economy/*`, `commands.rs`, `ipc/economy.ts`, or `Home.tsx`.**

## Summary of Changes

1. **Real Fail-Closed Backup/Restore/Export Engine (`crates/suit-import/src/backup.rs`, `lib.rs`):**
   - `create_backup`: consistent online snapshot via `VACUUM INTO` into `<data_dir>/backups/<profile>/`, immediately verified via a private staged copy (`verify::schema(..., true)`, `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, `application_settings.environment`, `suit_db::assert_stored_values`, `verify_audit_chain`, and `maintenance::check_binding`), hashed with SHA-256, and persisted atomically with `.meta.json`.
   - `list_backups`: scans `<data_dir>/backups/<profile>/` and recomputes SHA-256 live from disk on every read; tampered or missing-metadata files immediately report `verified = false` (`checksum_mismatch` / `missing_metadata` / `profile_mismatch`) and are blocked from restore.
   - `schedule_restore` / `cancel_pending_restore` / `apply_pending_restore`:
     - Validates single-segment `backup_id` and explicit confirmation phrase (`RESTAURAR` / `RESTORE`) in Rust.
     - Re-verifies the backup strictly on a private temporary copy — **never opens or modifies the source backup file** (proven byte-identical before and after restore, with zero `-wal`/`-shm` sidecars created beside the backup).
     - Automatically creates a verified safety pre-restore backup (`pre-restore-*`) of the current live database before staging `.pending-restore.json`.
     - Applies the swap atomically offline during startup **before** `AppState::open()` opens SQLite (cleaning stale `-wal`/`-shm`, keeping a rollback copy until post-swap SHA-256 passes, failing closed with active DB untouched if anything fails).
   - `export_sqlite_to` / `export_json_to`: exports a verified `.sqlite` snapshot or secret-free portable `.json` economic report (zero OAuth tokens or Discord webhooks), refusing symlinks, active SUIT databases (`same-file`), and internal backup directories.
2. **Tauri Desktop Wiring (`apps/suit-desktop/src-tauri/src/{backup,state,lib}.rs`):**
   - Exposes 7 typed IPC commands (`backup_list`, `backup_create`, `backup_schedule_restore`, `backup_cancel_restore`, `backup_export_sqlite`, `backup_export_json`, `backup_restart_app`), with all mutating commands guarded to `window.label() == "main"`.
   - Uses native Windows `rfd::FileDialog::save_file` for exports (never accepting arbitrary filesystem paths from the renderer).
   - Hooks `apply_pending_restore` in `lib.rs::setup` before `AppState::for_profile` / `state.open()`.
3. **Real `BKP-05` UI (`apps/suit-desktop/src/ipc/backup.ts`, `BackupRestorePanel.tsx`, `locales/{es,en}.json`):**
   - Removes all invented rehearsal snapshots, scenario buttons, and `MODO ENSAYO` badge.
   - Connects real create, list/verify, `.sqlite`/`.json` export, confirmation-phrase restore modal, pending-restore restart/cancel banner, and last-restore receipt banner.

## Verification

- Rust integration tests (`crates/suit-import/tests/backup_restore.rs`):
  - `create_verify_restore_preserves_source_and_rolls_back_state` (verifies real balance rollback, automatic pre-restore safety backup, and byte-identical untouched source backup with zero `-wal`/`-shm`).
  - `tampered_backup_and_cross_profile_restore_fail_closed` (detects 1-byte tamper, rejects tampered restore, blocks cross-profile Demo→Production restore).
  - `exports_verified_sqlite_and_secret_free_json_and_blocks_active_db_overwrite`.
- TS tests (`tests/unit/suit-desktop-settings-modules.test.ts`): verifies `BackupRestorePanel` wires real `backupIpc` with zero fake preview state + locale parity.

## What Owner Should Test

- In Settings → `BKP-05` (both DEMO and PRODUCTION profiles):
  1. Click **Crear copia verificada** and verify a real SHA-256 verified snapshot appears with viewer/QC/Ticket counts.
  2. Click **Exportar BD (.sqlite)** and **Exportar resumen (.json)**, pick a destination outside SUIT data, and verify both files write cleanly.
  3. Change a balance in DEMO, click **Restaurar** on the earlier backup, type `RESTAURAR`, confirm a pre-restore safety backup is created, click **Reiniciar y aplicar ahora**, and verify the prior balance is restored while the source backup stays verified and intact.
  4. Confirm cross-profile and tampered backups cannot be restored (fail-closed).
