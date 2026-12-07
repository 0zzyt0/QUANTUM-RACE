# QR-044 — QUANTUM AUDIO ENGINE

Owner feedback 2026-12-07: race, coin and giveaway open/close/announcements lack music and SFX. Proposed 1.0 feature, Claude ownership pending claim; coordinate QR-016/017/018/042/043/027. Do not delay critical publication/security work or change validated visuals or economy.

## Audio design

- Race: intro, countdown, launch, music bed, released overtakes/impacts/solar storm cues, final stretch, winner fanfare, podium. Use only actual released events; never reveal winner early. Limit simultaneous cues.
- Coin: opening jingle, voting loop, last five seconds, closure, ten-second spin tension and metallic rotation, landing impact exactly at the existing reveal boundary, distinct UEE/Vanduul victory cues, tie/no votes/cancelled/paused/failure truthful cues. No victory before actual settlement reveal.
- Giveaway: open/close notifications, OBS banner entrance and exit, periodic/temporary announcements synchronized to visible intervals, race launch uses race sound pack rather than duplicate cues, post-reveal celebration.
- Quiz: welcome theme, question bed, countdown, correct/incorrect, elimination, podium, end. Coordinate actual quiz states.

## Mixer and user settings

Central audio settings: master, music, SFX and notification volume, per-module overrides, mute, preview, reset, fade, optional quiet mode. Voice ducking for NOVA only when a reliable actual speech start/end or audio-level signal is available; otherwise provide manual music level and configurable OBS sidechain instructions. Do not infer speech duration from race event delivery. Custom local MP3/WAV/OGG imports via native picker, bounded validated decoded formats, managed assets, no arbitrary URL/path or executable content; support per-event replacement and original/redistributable bundled defaults with license attribution. Do not include unlicensed Star Citizen soundtrack or commercial songs. User may supply music they have rights to use.

## OBS and synchronization

Offer explicit playback routing: OBS source audio (default when configured) OR desktop preview/output, not both unintentionally. Design one elected/explicit audio authority across multiple OBS sources/clients; avoid repeated cues when preview, reconnect, browser refresh, source duplication or mode switching. Document OBS audio monitoring/capture and autoplay restrictions, with clear readiness/test controls; no claim that browser autoplay always works. Keep audio optional and non-blocking. Use the existing authoritative timelines and released event IDs, monotonic clocks, seek/replay behavior, dedup and generation fencing. Loops resume appropriate phase; do not replay stale one-shots. Stop/fade on hide, cancellation, disconnect, switch or shutdown. Demo isolated; OBS read-only and sanitized, no new control path to economy. Assets served only through bounded authorized routes. No external upload of audio.

## Tests and delivery

Unit tests for routing, cue mapping, dedup, fades, ducking policy, mute, timing, seek/reconnect, no early winner, periodic banner cycles; browser/Windows packaging tests with valid audio assets, owner OBS sound routing and NOVA voice mix validation. Record licenses, asset sizes and defaults, ES/EN settings and handoff. No official draw authorization or main/develop merge. Implementation and actual audio assets pending; user has not selected exact tracks.
