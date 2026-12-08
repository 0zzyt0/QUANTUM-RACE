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
