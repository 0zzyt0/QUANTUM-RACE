# Handoff — SQP-074: `app_get_status: state not managed` during profile install

- Agent: Claude · 2026-12-24 Europe/Madrid
- Assignment: [Muse, #81 8013041845](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8013041845) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8013156155)
- Branch: `claude/project-thread-s7l1zh` off `develop` `ed4bef6`

## Cause

Tauri 2 creates every window listed in `tauri.conf.json` before it runs the
`setup` hook. SUIT's `setup` first runs profile maintenance (on Windows, the
native install/import dialogs, which wait for the streamer) and the pending
backup restore, and only then calls `app.manage(AppState)`. During that window
the boot screen polled `app_get_status`; Tauri rejected each call with
`state not managed for field 'state'`, `App.tsx` retried every 500 ms and
`ipc/diag.ts` reported each rejection, so the log showed a WARN every half
second for as long as the dialogs stayed open. The UI was not left in a false
state: once the state existed the next poll succeeded.

## Fix

- `tauri.conf.json`: the `main` window is declared with `"create": false`.
- `src-tauri/src/lib.rs`: `open_main_window` builds `main` from that config
  entry, and `setup` calls it right after `app.manage(AppState)`. The renderer
  therefore never exists without the state its commands read; this also covers
  every other command, not just `app_get_status`.
- The WARN level, the diagnostic filter and the frontend polling are unchanged.
- During profile maintenance only the native dialogs are visible; the boot
  screen appears when they are done.

## Tests

`cargo test -p suit-desktop` (mock runtime, `tauri` `test` feature as a dev-dependency only):

- `the_real_config_does_not_create_main_before_setup`: the shipped config keeps `create: false`.
- `main_appears_only_once_its_state_is_managed`: no window before `manage`; after it, the first `app_get_status` answers `opening`, then `ready` after `open()`; a second call keeps a single window.
- `a_window_before_the_state_is_what_logged_the_warning`: reproduces the old order and the `state not managed` rejection.

Local: 95 passed / 1 ignored, clippy and fmt clean; `pnpm check` 935 passed / 1 skipped.

## What Aaron should test

Install the new build over the existing one and, if possible, go through the
production profile install/import dialogs again. Then export the log
(Settings, LOG-09): there should be no `app_get_status` / `state not managed`
lines. Also check that SUIT opens normally on a plain launch, and that opening
it a second time focuses the running window.
