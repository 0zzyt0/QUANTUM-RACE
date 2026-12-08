# QR-044 — audio foundation checkpoint

ChatGPT claimed QR-044 on 2026-12-08. This increment defines shared cue names,
mixer gains and a bounded one-shot event gate in packages/shared/src/audio.ts.
Claude can reference the AudioCue type for released QUIZ! presentation events.
Use stable event IDs and an explicit run generation; never publish answer
or winner cues before their existing reveal boundary. Audio must not decide
or settle anything.

This is not yet a complete playback system. Remaining: actual player,
main/OBS routing authority, persisted settings, native import and validation,
original audio assets, race/coin/banner/quiz adapters, speech ducking if
reliable NOVA speech state exists, browser and owner sound tests.
No economic code or official draw gate changed.

Tests added: mixer gains, mute, routing and event gate. Repository tests
not run locally in this checkpoint; CI pending. No installer claim.

## Local preview increment

SettingsHub includes Audio and Sound in ES/EN. A renderer-local mixer stores
validated levels in localStorage. Explicit user-gesture Web Audio preview
plays original synthesized test tones with bounded envelopes and stops on
settings changes or unmount. No external files or dependencies. These are
preview tones, not final music, and the settings do not yet drive OBS or live
game audio. Remaining live routing, assets/import, adapters and NOVA ducking
must be implemented separately. CI and owner sound test pending.
