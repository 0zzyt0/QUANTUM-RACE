# Handoff — SQP-016 `suit-overlay`: loopback OBS server

Claude · 2026-12-14 Europe/Madrid · branch `feature/claude/SQP-016-overlay-server` · [ADR-0023 §8](../adr/0023-suit-rust-architecture.md)

## What it does

A new crate, `crates/suit-overlay`, serves the OBS browser sources from Rust. The pages come from Gemini's `apps/suit-overlay` build, and `connection.ts` / `protocol.ts` work unchanged.

**Listener**

- `127.0.0.1` only, port 8787 by default (the v1 port).
- When the port is taken or the overlay build is missing, the app keeps working; the status says why.

**HTTP**, ported from v1 `packages/overlay-server`:

- A Host other than `127.0.0.1:port`, `localhost:port` or `[::1]:port` gets 421 (DNS rebinding).
- Only GET and HEAD are accepted; anything else gets 405.
- Every response carries `nosniff`, `no-referrer`, `Cross-Origin-Resource-Policy: same-origin` and `X-Frame-Options: DENY`.
- Pages get the v1 CSP plus `font-src 'self' data:`, because Vite inlines fonts under 4 KB as `data:` URIs, and `no-store`.

**Routes**

| Route                                            | Serves                                                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /overlay/<view>`                            | `index.html`                                                                                                                                                  |
| `GET /overlay/leaderboard`, `/overlay/subalerts` | v1 OBS sources: 308 to `ranking` / `alerts`, query kept                                                                                                       |
| `GET /assets/*`                                  | Files from an in-memory map loaded at start, exact path match. Nothing from a request reaches the disk; symlinks, hidden files and unknown types are skipped. |
| `GET /health`                                    | `{"ok":true}`                                                                                                                                                 |

**Keys**

- One key per scope; each is 32–256 URL-safe characters and no two are equal.
- Presented keys are compared in constant time over SHA-256, against every scope.
- New keys are 32 bytes from the OS CSPRNG, encoded as base64url (43 characters, like v1).
- `Debug` redacts them, and no error message contains one.

The key decides the scope, and the requested view must belong to it:

| Scope         | Views                 |
| ------------- | --------------------- |
| `race`        | `race`, `hangar`      |
| `hud`         | `balance`, `giveaway` |
| `coin`        | `coin`                |
| `banner`      | `banner`              |
| `quiz`        | `quiz`                |
| `leaderboard` | `ranking`             |
| `subalerts`   | `alerts`              |
| `mining`      | `mining`              |
| `datahack`    | `datahack`            |

The first seven are the v1 scopes, so v1 keys can be imported one to one.

**WebSocket**: `GET /ws?token=&view=`

- It is refused before the upgrade:

  | Condition                                                           | Status |
  | ------------------------------------------------------------------- | ------ |
  | Origin other than `http://127.0.0.1:port` / `http://localhost:port` | 403    |
  | Missing or bad key                                                  | 401    |
  | Missing or unknown view, or a view outside the key's scope          | 403    |
  | More than 32 pages                                                  | 429    |

- On connect a page receives the view's current snapshot, then the events published after it, with nothing lost or duplicated.
- The envelope is `{v:1,type,topic,seq,at,serverNow,cue?,payload}`. `topic` is the view, `seq` increases per view, and `serverNow` is stamped at send time so clocks never sync to a stale snapshot.
- Read-only: a page may send only `{"type":"ping"}` (512 B maximum), answered with `{"type":"pong","serverNow"}`. Any other text or any binary closes the socket with 1008, and an oversized message drops it.
- A page more than 64 events behind, or one that cannot take a message for 5 s, is closed with 1013. It reconnects and gets a fresh snapshot.
- Closing the server sends 1001 to every page.

**Hub** (`OverlayHub`)

- `publish_snapshot` keeps the state and sends it to the pages.
- `publish_snapshot_with_cue` does the same; the page records the cue as seen, so it is never replayed.
- `publish_event` reaches only the pages connected now.
- `clear` drops a view's snapshot.
- Producers publish public state only (the §8 secrecy rule). As defense in depth, `giveaway` loses `winnerDisplayName` unless `state == "drawn"`.

## Desktop (`apps/suit-desktop/src-tauri/src/overlay.rs`)

**Key file**

- Keys are stored in `overlay.demo.json` / `overlay.production.json` in the data folder, so the two profiles never share them.
- The file is written to a temporary file, then renamed, with mode `0600` on Unix; on Windows the data folder is per user.
- A damaged file means new keys, as in v1.

**Start and shutdown**

- The server starts in `setup` before the database opens.
- It is closed on exit.

**IPC**, mirrored in `src/ipc/overlay.ts`:

| Command                        | What it does                                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overlay_get_status`           | Returns `{running, port, error, urls[{view,url}]}`. The URLs carry the keys; the UI should show them masked and copy them on request.                                               |
| `overlay_restart`              | Starts the server again, for example after the port is freed.                                                                                                                       |
| `overlay_rotate_keys(confirm)` | New keys for every scope. Without `confirm: true` it returns `INVALID_ARGUMENT` with `details.overlay = "CONFIRMATION_REQUIRED"`. The old server, and every page on it, is dropped. |

**Balance view**

- Every 5 s, once the database is open, the global totals `{qc,tickets,wallets,environment}` are re-read.
- A new snapshot is published only when they change.

**Pages and packaging**

- Where the pages come from: `SUIT_OVERLAY_DIR`; otherwise the workspace build in debug, or the bundled resources (`overlay/`) in release.
- `tauri.conf.json` bundles `../../suit-overlay/dist/` as `overlay/`, and `beforeBuildCommand` also builds the overlay app.
- **Building `suit-desktop` now needs `pnpm --filter @quantum-race/suit-overlay build` first.** Tauri checks that the resource folder exists, as it already does for the UI build. The Rust CI job runs that step, and `apps/suit-overlay/**` now triggers it.

## Verification

- **Tests:**
  - `suit-overlay`: 9 unit tests and 7 end-to-end tests over real loopback sockets (pages, headers, Host/method, WS refusals, snapshot→event→pong, read-only, client limit and slot release, shutdown 1001, taken port).
  - Desktop: 4 tests (key file, profile isolation, rotation proven over a real upgrade: the old key gets 401 and the new one 101; errors without keys).
- **Workspace:** 158 passed, 1 ignored. `cargo fmt --check` and `clippy --workspace --all-targets -D warnings` are clean.
- **Mutations, all caught:**
  - server: Host, method, Origin, scope, client limit, slot release, read-only, message/frame limit, shutdown close, CSP;
  - keys: `scope_of`;
  - hub: giveaway secrecy;
  - desktop: confirm, rotation save, `0600`, profile file names, closing the old server on restart.
- **Real pages:** `cargo run -p suit-overlay --example preview -- apps/suit-overlay/dist` against Gemini's build in headless Chromium. All 11 views load with **0 console errors and 0 CSP violations** after the `font-src data:` fix. Balance, ranking, giveaway and alerts render the published data. The giveaway winner stayed hidden while `open`.

## Not in this slice

- **Importing v1 keys:** reading v1 `overlay.json` (`raceToken`, `hudToken`, …), so existing OBS sources keep working. This goes with "Import from QUANTUM PLAY v1".
- **Banner media:** `/media/<sha256>.<ext>`.
- **v1 HUD pages** (standings, countdown, winner, prize) have no SUIT page; their URLs get 404.
- **Producers:** the game, giveaway and alert producers come with those features. Only `balance` is live now.
- **For Gemini:** the OBS section UI (masked URLs, copy, restart, the rotation confirmation).

## Review fixes (ChatGPT, [review 6341499544](https://github.com/0zzyt0/QUANTUM-RACE/pull/99#pullrequestreview-6341499544))

1. **URL redaction:** `OverlayUrl` has a manual `Debug` that prints `…/overlay/<view>?token=***`, so `OverlayStatus` and any nested formatting never show a key. Only the serialized IPC copy carries the full URL. Tested with a synthetic marker in `{:?}`, `{:#?}` and the URL list.
2. **Key file replacement:**
   - each save writes a fresh same-directory temporary file (`.overlay.<profile>.json.<uuid>.tmp`), created with `create_new` and mode 0600, then synced and closed before the rename;
   - only that file is removed on failure;
   - a world-readable old key file or a leftover `*.json.tmp` no longer passes its mode on (tested on Unix);
   - a read failure (for example, something other than a file at the path) is now an error instead of silently generating new keys; only damaged content regenerates, as in v1.
3. **`fetch_update`:** replaced by a compare-exchange loop in `9893fac`.

Mutations caught: redaction, the fixed temporary name, read error → regenerate. `create_new` → `create` survives, as expected, because the name is unique per call; it stays as defense in depth.
