# ADR-0010 — NOVA AI race commentator over NOVA's local «QUIZ!» bridge

- Status: Proposed (QR-018), pending ChatGPT review
- Date: 2026-12-02
- Author: claude

## Context

Spec §25 asks for NOVA AI to act as race commentator, with scripted fallback lines, ES/EN, and no paid service. ChatGPT's QR-018 brief adds:

- inspect the real NOVA-AI repository before choosing a mechanism;
- versioned, deduplicated events with session ids, priorities, a bounded queue, expiry and reconnection;
- configurable frequency, language, personality, broadcast delay and mute;
- demo and replay commentary switched separately;
- the winner outranks old chatter but is never spoken before the reveal.

It also sets hard limits. NOVA must never receive:

- the race plan, future events or the unrevealed winner;
- seeds or the verification file before the reveal;
- Twitch ids or OBS credentials.

Names are untrusted text, and nothing may trigger Star Citizen key presses.

The owner added that NOVA already exposes a bridge on `127.0.0.1:2957`.

## What NOVA actually offers (inspected, `0zzyt0/NOVA-AI`)

`core/quiz_bridge.py` and `docs/PUENTE_QUIZ.md` define protocol v1:

| Call                                      | Meaning                                                                                                                                                   |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /quiz/v1/estado`                     | status, app version, speaking flag                                                                                                                        |
| `POST /quiz/v1/decir {v:1,id,tipo,texto}` | NOVA **speaks the text as given** (no AI rewriting). 202 accepted, 200 `repetida` for a repeated id, 429 rate limit, 401 bad key, 400/403/413/415 invalid |
| `POST /quiz/v1/callar`                    | stop speaking                                                                                                                                             |

Rules enforced by NOVA:

- `Authorization: Bearer <key>` (generated in NOVA «Ajustes › 🏆 QUIZ!»);
- Host must be `127.0.0.1:<port>` or `localhost:<port>`;
- any `Origin` or `Sec-Fetch-*` header is refused (no browsers);
- text ≤ 400 characters;
- `id` matches `^[A-Za-z0-9_.:-]{1,64}$` and is deduplicated;
- `tipo` matches `^[a-z0-9_]{1,32}$`;
- at most 6 in a burst and 20 per minute.

There is no volume, voice or language API: those stay in NOVA. The bridge has no keyboard or game control; it only reaches NOVA's speech queue.

## Decision

### 1. Who writes the words

QUANTUM RACE writes every line; NOVA only voices it.

- Lines come from fixed ES/EN tables per personality (epic, military, sports, humour, professional) or the owner's own lines (custom).
- Each line is picked deterministically from the event id, so replays sound the same.
- These tables are also the scripted fallback the spec asks for.
- No AI model sees race data, so no prompt can be injected through a pilot name.

### 2. What the commentator can see

`NovaRuntime` (desktop main) subscribes to `SessionHub` with the **HUD scope**: the same redacted view an untrusted OBS source gets (ADR-0009).

- It receives session snapshots without the race input, plus `ReleasedEvent`s once their race time has come.
- The winner exists only in the `winner_revealed` event, released at `finishMs`.
- The commentator therefore cannot leak what it never has: no plan, future events, seeds, envelope, Twitch ids or OBS keys.
- Tests assert that the winner line is spoken only after the finish, and only from a released event.

### 3. Event model

The released-event schema v1 (ADR-0009) already provides:

- `id` = `qr:<session>:<run>:<index>`, stable and ≤ 64 characters, valid as a NOVA id;
- `t`, type, display name, tickets, totals and phase.

`commentEventOf` maps it to 14 commentable moments. Only the briefing phase and the «3» of the countdown are spoken. The NOVA `tipo` is the moment name.

Deduplication happens at two levels:

- the commentator keeps a bounded seen-set;
- NOVA itself answers `repetida` for a repeated id.

### 4. Queue

- **Priority:** winner 100, impossible jump 95, final jump 80, countdown 75, finalists 70, briefing 65, launch 60, critical storm 55, overtake 45, elimination 40, engine failure 30, asteroid 25, boost 20, shield 15.
- **Expiry:** each moment has a TTL (2.5–30 s); stale lines are dropped, never spoken late.
- **Size:** bounded to 6 lines; overflow drops the lowest priority.
- **Order:** lines are spoken in race order.
- **Frequency:** sets the minimum priority and the gap between ordinary lines (low 55 / 7 s, normal 25 / 4 s, high 0 / 3 s).
- **Rate:** a token bucket (5 burst, 18 per minute) stays under NOVA's limits. Ordinary lines leave one token free for a winner line. A 429 is retried with the same id while the line is still fresh.
- **Delay:** 0–10 s for delayed broadcasts.

### 5. The winner

- A released winner event clears queued chatter.
- If one of our lines may still be playing (20 s window), it sends a single `callar`. This is configurable.
- The winner line then goes first.
- It is never spoken before release: a seek past the finish releases only the reveal, never the skipped events (ADR-0009 semantics).

### 6. Pause, seek, restart, unload

- Pause, seek, restart and unload drop queued ordinary lines.
- Pause or unload also send `callar`, but only if one of our lines may still be playing, so NOVA's own chat is not cut.
- A new session or run resets the queue.

### 7. Demo, rehearsal and replay

- `commentDemo` covers demo previews and rehearsals.
- `commentReplay` covers any race already shown.
- They are separate switches; defaults are demo on, replay off.

### 8. Names

`speakableName` turns a pilot name into plain text:

- strips control, invisible and bidi characters and braces;
- caps the name at 25 characters.

`fill` replaces placeholders in a single pass, so a name like `{chance}` cannot create a new placeholder.

### 9. Pairing key and transport

- The key is pasted once in the «Integración NOVA AI» page. The renderer sends it to main and never gets it back (the DTO only has `keySet` and `keyProtected`).
- Main stores it in `nova.json` (mode 0600) sealed with Electron `safeStorage` (Windows DPAPI). If the OS offers no encryption, it is stored plain and the page says so in orange.
- The client only connects to `127.0.0.1:<port>`, port 1024–65535, default 2957.
- It never sends browser headers, uses a 2.5 s timeout, and polls `estado` every 10 s for status and reconnection.

## Consequences

- No new server or open port in QUANTUM RACE. NOVA owns its endpoint and limits.
- Volume, voice and TTS engine are set in NOVA. The page says so.
- **Not claimed as working until a real end-to-end voice test with NOVA succeeds.** Verified so far:
  - protocol level, against NOVA's real `QuizBridge` Python code run locally with a logging voice;
  - from the packaged desktop flow: pairing, «Probar voz» and a full demo race, with the winner line only after the finish.
- Future: if NOVA adds richer endpoints (AI-written commentary), only already-released event data may be sent, under the same HUD-scope rule.

## QR-038 hardening (2026-12-07, from the QR-014 review, issue #19)

- **Key at rest:**
  - never stored in plain text;
  - without secure storage (including Linux `basic_text`) the key is kept in memory for the session only, and the page says so;
  - a `plain:` key left by an older build is sealed or removed on load.
- **Endpoint:** changing the port, which is where the key is sent, needs a native confirmation.
- **Queue lifecycle:** every event that makes pending speech obsolete bumps a generation, and a late reply from an older generation can no longer re-queue a line. Those events are:
  - a session or run change, a seek, a pause, an unload;
  - any settings change or a client change;
  - mute, or the owner's «Callar».
- **«callar» is opt-in.** `interruptForWinner` now defaults to false, for both the winner and pauses, because «callar» also stops NOVA's own speech. When enabled, it is sent right before the winner line, at its **delayed** time, and awaited first.
- **Owner «Callar» and mute** drop everything pending, the winner line included.
- **Bridge client:**
  - a hard overall deadline (not only a socket idle timeout);
  - an 8 KiB response cap (the connection is destroyed beyond it);
  - JSON-object check;
  - a bounded, printable version string.
- **Wording:** HTTP acceptance is not audible delivery; the status says «Última frase entregada a NOVA».

## Addendum — ChatGPT re-review N1–N4 (QR-038, 2026-12-07)

- **N1: fencing of replies.**
  - Bridge replies are bound to a client/settings epoch. A late reply cannot change the connection, the last line, the sent count or the queue after a mute, disable, re-pair, port change or reset. This covers line replies, 429s, status and the voice test.
  - Rate-limit tokens are still spent for late replies, which is conservative.
- **N2: session filtering.**
  - Events are accepted only for the current session id **and** run.
  - This is checked before the event id is remembered or the queue is modified.
  - Policy: a held winner line survives a pause or seek in the same run, because the winner was already shown on screen. A restart or new run drops it.
- **N3: key storage.**
  - A sealed key (`ss1:`) is opened only while secure storage is available.
  - A sealed record found without secure storage may be a Linux `basic_text` record from an older build. It is removed, with no weak fallback, and the owner pairs again.
  - A key sealed on another machine or user is reported `unusable`.
  - A migrated plain key is flagged `rotate`. If the file cannot be rewritten, the key is used for this session only and flagged `plain_left_on_disk`.
  - Disk writes happen before memory changes.
- **N4: bridge replies.**
  - Only the exact success shapes of NOVA's bridge count as success: `202 {ok:true}`, `200 {ok:true, repetida:true}`, `callar 200 {ok:true}`, and `estado` with `app: "NOVA AI"` and a boolean `hablando`.
  - Cut or aborted replies are failures.
  - Lines, the voice test and «callar» are serialized.
- **Limits** (disclosed):
  - `queued` means NOVA **accepted** the line into its speech queue, not that it was heard.
  - Speech NOVA already accepted can only be cut with the global «callar», which also stops NOVA's own speech.
  - No audible timing proof exists yet: an owner voice test with the real NOVA is still required.
