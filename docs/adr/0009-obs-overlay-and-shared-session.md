# ADR-0009 — OBS overlays: one shared playback session, localhost read-only server

- Status: Proposed (QR-017), pending ChatGPT review (Issue #18)
- Date: 2026-12-02
- Author: claude

## Context

The race (ADR-0008) must reach OBS as browser sources. Spec §24 and Issue #18 add these requirements:

- reuse `RaceView`, and use one authoritative timeline for the desktop and every source;
- transparent output, 1080p/1440p/4K and 9:16;
- reconnect after OBS refreshes without a new result;
- read-only endpoints on loopback, with credentials and Host/Origin checks;
- no database, admin or secrets exposed;
- the full race plan only to trusted local playback;
- no winner to NOVA AI or HUD clients before the reveal;
- visible OFFICIAL / DEMO / REHEARSAL / REPLAY labels.

## Decision

### One session, one clock

`SessionHub` (package `@quantum-race/overlay-server`, in the Electron main process) owns the only playback session. It holds:

- the race input (roster, weights, official winner, cinematic seed, duration);
- labels (`kind`, `drawId`, `prize`, `replay`);
- a clock `{status, anchorRealMs, anchorRaceMs}`.

Every player computes `t = advanceRaceTime(plan, anchorRaceMs, now − anchorRealMs)`. The slow motion near the finish is part of this shared function (moved from the renderer into `race-engine`), so all views show the same moment.

`RaceView.setClock()` makes the renderer follow it. A jump (seek, restart, reconnect) is treated as a seek, so effects are not replayed.

`load()` rebuilds the plan and runs `assertPlanConsistent(plan, {winnerName, participants})`. An inconsistent input never becomes a session. The hub has no way to choose or change a winner.

The desktop Race Director is just another player. It controls the session through IPC (`race.load`, `race.control`, `race.session`) and follows the same clock.

### Two scopes over one WebSocket

| Scope  | Who                                                     | Receives                                                                                                                                                                                                 |
| ------ | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `race` | the OBS race source (trusted, local, holds the key)     | session snapshot **with the race input**, which includes the winner, so it can render the deterministic plan                                                                                             |
| `hud`  | standings / countdown / winner / alerts / prize sources | only `liveStateAt(plan, t)`: phase, counts, visible standings and past events, plus events released at their own time. The winner appears only once `t ≥ finishMs`. No input, no plan, no future events. |

NOVA AI (future QR-018) plugs into `SessionHub.onEvent`, which only fires when an event's time has come. Seeking past events does not release them.

### Server

Fastify on `127.0.0.1:8787` (configurable in `overlay.json`). It refuses to bind elsewhere.

- **Host header** must be `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`, otherwise 421. This blocks DNS rebinding.
- **GET/HEAD only**, otherwise 405. Routes:
  - `/overlay/{race|standings|countdown|winner|alerts|prize}`;
  - `/assets/*` (static, no dotfiles, no listing);
  - `/health`.
- **Security headers:** strict CSP (`connect-src` only the same loopback origin), `no-store`, `nosniff`, `no-referrer`, `X-Frame-Options: DENY`. No CORS headers at all.
- **WebSocket `/ws`:** needs both an exact same-origin `Origin` (an OBS source loaded from the server sends it; a web page in the streamer's browser cannot fake it) and the access key (32 random bytes, base64url, constant-time compare).
  - The key is checked before the upgrade.
  - Maximum 32 clients.
  - Client messages are limited to 512 bytes. Anything but `{"type":"ping"}` closes the socket (read-only).
- **Logging is off**, because query strings carry the key. Error messages shown in the app have the key masked.
- **The key** is stored in `<data>/overlay.json` (mode 0600 where supported). It can be rotated from the app with a native confirmation.

### Overlay app

`apps/overlay` (Vite + React + Tailwind) is built to static files. It ships in `resources/overlay` and is served by the app. It reuses:

- `RaceView` (no second renderer);
- the shared HUD (`@quantum-race/ui`, now also used by the desktop);
- the same locales.

URL parameters are `lang`, `layout` (16:9 / 9:16 / auto), `transparent`, `quality` (`auto` | `high` | `medium` | `low`), `fps`, `scale` (internal resolution), `hudScale`, `hud` (parts) and `labels`.

The HUD and the name tags scale with the source size, so 1080p, 1440p, 4K and 1080×1920 read the same.

Demo, rehearsal and replay sessions are always labelled, even when the status element is hidden.

The client reconnects forever with back-off (0.5 → 5 s). Every reconnection gets the current session and clock.

### REPLAY

The first play of an official or rehearsal race writes `race.started` to the hash-chained audit log. Later loads or restarts of the same draw are labelled REPLAY, also after app restarts. Demo previews are never REPLAY.

### Performance presets (owner PC: RX 7900 XT + OBS)

| Preset   | Size      | Settings                                    |
| -------- | --------- | ------------------------------------------- |
| 1080p60  | 1920×1080 | quality auto (starts high), 60 FPS, scale 1 |
| 1440p60  | 2560×1440 | quality auto (starts high), 60 FPS, scale 1 |
| 4K       | 3840×2160 | quality auto, 60 FPS, internal scale 0.75   |
| Vertical | 1080×1920 | quality auto, 60 FPS, scale 1               |

**Automatic fallback:** the FPS is measured over 2 s windows. After two windows below 80 % of the target, quality drops one level (high → medium → low: pixel ratio, bloom, trail emitters). It never goes back up, to avoid oscillation. These are targets, not benchmarks.

## Review fixes (Issue #18, 2026-12-02)

- **Separate keys per scope, enforced by the server.** `overlay.json` holds a `raceToken` and a different `hudToken`. The key alone decides the scope. A HUD key asking for `scope=race` gets 403, and so does a race key asking for `scope=hud`. A single-key file from an earlier build keeps its key for the race source and gets a new HUD key. NOVA AI has no network access to this server: it is fed in-process from HUD-scope data (QR-018), and it never holds a race or HUD key.
- **Reveal semantics.** A session has runs: load = run 1, every `restart()` = next run.
  - Within a run, the winner is revealed when race time first reaches the finish, by playing or by seeking.
  - `winner_revealed` and `impossible_jump` are released exactly once per run, at that moment.
  - Ordinary events jumped over by a seek are never released.
  - Seeking back after the reveal neither repeats nor hides it.
  - `meta.revealed` and `meta.run` are part of every snapshot.
  - Before the reveal, no HUD message and no released event names the winner.
- **Event schema and ids.** Released events use schema `v: 1`. Each has `id = qr:<session-prefix>:<run>:<index>`, which is stable, unique per run and at most 64 chars (it fits NOVA's id rule), plus `t`, `releasedAt`, `type` and public fields. The hub releases each plan event at most once per run (index set), independent of clock behaviour. Consumers can also deduplicate by id.
- **Monotonic clock.** The hub's default time source is `performance.timeOrigin + performance.now()`, which never jumps with wall-clock changes. Clients re-derive their offset from every message's `serverNow`.
- **Isolation and slow consumers.**
  - Every subscriber call and the `onEvent` consumer are wrapped. A throwing client or an offline NOVA cannot stop the race or other clients.
  - A WebSocket client with more than 1 MB buffered is closed (1013).
  - Periodic HUD refreshes are skipped for a client with more than 128 KB buffered.

## Consequences

- The plan (with the winner) reaches only the authenticated local race source. Anyone who can read the OBS config or the app's data folder can see the key. That is the same machine and the same user who can already open the database.
- The desktop polls the small session state over IPC (4 Hz). Smooth motion comes from the local clock formula, not from polling.
- The overlay build must exist before packaging. The desktop `build` and `dist:win` scripts build it first, and `extraResources` ships it.
- Rebuilding the overlay while the app is running breaks open sources until the app restarts (development only).

## Not covered yet

- The giveaway states `RACING` / `WINNER_REVEALED`.
- Persisting race runs beyond the audit marker.
- Sound.
- A port selector in the UI (edit `overlay.json`).
- NOVA AI delivery (QR-018).
- Real OBS (CEF) on Windows and measured FPS on the owner's GPU.
