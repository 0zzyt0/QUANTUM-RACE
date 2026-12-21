# Handoff — SQP-036 Twitch alerts on the SUIT overlay, with a sound per type

- **Agent:** Claude · 2026-12-21 Europe/Madrid
- **Branch:** `feature/claude/SQP-036-twitch-alerts` from `develop` `ed9ccb6`
- **Task:** [Muse's assignment on #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7912115337); the owner gave the go.
- **Scope:** presentation only. No economy, ledger or database change.

## What changed

### Host producer (`apps/suit-desktop/src-tauri/src/alerts.rs`, `twitch.rs`, `state.rs`)

The EventSub `committed` hook runs once per newly committed receipt. It now maps the event to one `AlertEventItem` and publishes `{items: [item]}` on `View::Alerts`, with cue `alert:<event id>`. A redelivered event has no new receipt, so it is never alerted twice. A page that reconnects gets no replay.

| Event                           | Alert      | Fields                                   |
| ------------------------------- | ---------- | ---------------------------------------- |
| `channel.follow`                | `follow`   | name                                     |
| `channel.subscribe`, not a gift | `sub`      | name, tier                               |
| `channel.subscription.message`  | `resub`    | name, tier, months                       |
| `channel.subscription.gift`     | `gift_sub` | name or `null` if anonymous, count, tier |
| `channel.cheer`                 | `bits`     | name or `null` if anonymous, bits        |
| `channel.raid`                  | `raid`     | name, viewers                            |

Not alerted:

- subscription end;
- the per-recipient subscribe of a gift bundle, because the bundle alert covers it;
- hype trains and stream notices;
- any event delivered more than 2 min after Twitch sent it (`STALE_AFTER_MS`). It is still recorded.

Only display names leave the host. There are no user IDs, no chat or resub text, and no `qcAwarded`, because earning from these events is still paused.

### Rehearsal (`alerts_rehearse`, `ObsStudioPanel`)

- Every button on the app's "Cola de alertas Twitch" panel also calls `alerts_rehearse(kind)`. That publishes a rehearsal alert to the same page, with made-up names and `test: true`.
- The overlay shows those with an **ENSAYO / TEST** tag, so a rehearsal never passes for a real alert on stream.
- The panel says whether the alert was sent, or whether the overlay server is down.
- `resub` was added to the panel.

### Sound per type (`apps/suit-overlay/src/alertSoundData.ts`, `alertSounds.ts`)

The sounds are procedural Web Audio, with no files and no URLs. They match the proposal on #81:

| Type     | Sound                                        |
| -------- | -------------------------------------------- |
| follow   | soft 2-note rising chime                     |
| sub      | bright 3-note major arpeggio                 |
| resub    | the arpeggio plus a high 4th note            |
| gift_sub | sparkle cascade of 6 bell notes              |
| bits     | coin "ka-ching": 2 blips and a click         |
| raid     | low warp sweep with a rumble, then an impact |

- **Volume:** `?volume=0–100` in the OBS URL, default 40. `0` mutes. The gain is squared and capped at 0.5.
- **Demo preview:** `?demo=1` is silent unless `&sound=1` is added.
- **OBS:** OBS allows autoplay. To hear it, tick "Control audio via OBS" on the browser source, or leave it unticked to play through the desktop. A normal browser tab stays silent until it is clicked once.

### Your own sound files (owner request, 2026-12-21)

Aaron asked to choose his own audio file per alert type instead of fixed sounds. The built-in sounds above stay as the default.

- **Choosing:** the app's OBS page has a new **Sonidos de las alertas** card. For each kind there are **Elegir archivo**, **Volver al sonido de serie** and **Probar** (a rehearsal on OBS).
- **Formats:** OGG, MP3 or WAV, up to 5 MB.
  - Rust decides the format from the file's first bytes (`OggS`, `RIFF…WAVE`, `ID3` or an MPEG frame), never from its name.
  - Anything else is refused with `details.alertSound` = `UNSUPPORTED_FORMAT` or `TOO_LARGE`.
- **What the renderer sends:** only the file's bytes, as the raw IPC body (`alerts_set_sound`, kind in the `x-alert-kind` header). It never sends a path.
- **Storage:** Rust keeps a copy in `alert-sounds/` in the data folder, as `<kind>.<sha256 prefix>.<ext>`.
  - The copy is written aside and then renamed, and the earlier file of that kind is removed.
  - The folder is shared by both profiles, because it is presentation, not data.
- **Serving:** the overlay server serves the file at `/alert-sounds/<kind>?token=<alerts key>&v=<version>`.
  - Any other key answers 401. An unknown kind, a missing file or a wrong version answers 404. A file whose content does not match its format is never served.
  - The page CSP gains `media-src 'self'`.
- **How the page knows:** the `alerts` snapshot now carries `sounds: {kind: version}`.
  - The page plays the file with the same volume curve as the built-in sounds.
  - A new alert cuts a still-playing file short.
  - If the file cannot play, the built-in sound plays instead.
- **Demo:** the `demo=1` preview always uses the built-in sounds.

### Overlay fixes found while testing (`AlertsOverlay.tsx`)

- Several alerts arriving in the same render were dropped except the last one. Every buffered event is now read, and the id dedup still shows each alert once.
- The hide timer lived in the dequeue effect, so a queue change could cancel it and leave an alert on screen. Sound and timer now belong to the shown alert alone.

## How to test (owner)

1. In OBS, add a browser source with the alerts URL from the app's **Overlay OBS** page (`/overlay/alerts?token=…`).
2. In the app, open the OBS studio panel and press each alert button.
3. The alert appears in OBS with the **ENSAYO** tag and its own sound.
4. With Twitch connected and the stream live, a real follow, sub, gift, bits or raid shows without the tag.

## Checks

- **Rust:** 351 passed. Clippy 1.100 with `-D warnings` and fmt are clean. New tests:
  - the mapping for every kind;
  - anonymity;
  - no private IDs;
  - the skipped kinds;
  - the stale limit;
  - the hub publish with its cue;
  - unique, tagged rehearsals;
  - the host hook.
- **`pnpm check`:** 81 files, 826 passed, 1 skipped. New: `tests/unit/suit-overlay-alerts.test.ts` checks that the sounds are distinct and short, that the volume never clips, the URL params and the demo silence.
- **Chromium, with a fake WebSocket:**
  - the rehearsal shows the ENSAYO tag;
  - a duplicate is dropped;
  - a real alert follows in order;
  - every alert hides after its time;
  - `demo=1` creates no oscillator, `demo=1&sound=1` plays, and `volume=0` stays silent.
- **Custom files, end to end:** the real overlay server (`examples/preview.rs`, now with an optional sound file) served a WAV that Chromium played with no CSP error, at volume 0.25 for `volume=50`. With a custom file, no built-in oscillator played.
- **The sounds panel**, with a mocked backend: the file's bytes went out as the raw body with the kind header, and the row switched to "Archivo propio · WAV · 43 KB".
- **Not verified here:** a real Twitch event end to end, and the sound as heard inside OBS on Windows. MP3 playback inside OBS depends on its browser build. OGG and WAV are the safest choice.

## Owner decisions (2026-12-21, [via Muse](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7919258143))

- The six built-in sounds are approved as proposed.
- Rehearsals are allowed in the Production profile too, always tagged ENSAYO. This is how it already works.
- Your own files: choose them in the app's OBS page, in **Sonidos de las alertas**. Use short sounds of a few seconds.
