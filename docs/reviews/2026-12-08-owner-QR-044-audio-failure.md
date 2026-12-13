# QR-044 — Owner audio validation failed

2026-12-08. Tested build 234f809 (CI 48125860513, artifact 16198680433).
Owner reports all fifteen checks ERROR. No positive physical audio validation.

- FAIL: Manual playback
- FAIL: Master volume
- FAIL: Global mute
- FAIL: MP3 import
- FAIL: Assign race music
- FAIL: Automatic race audio
- FAIL: Coin audio
- FAIL: Quiz audio
- FAIL: Advertisement audio
- FAIL: UI interaction audio
- FAIL: Music looping
- FAIL: NOVA speech attenuation
- FAIL: NOVA volume restoration
- FAIL: OBS capture
- FAIL: Duplicate sound prevention

Treat as blocking functional acceptance. Some downstream checks may be
unobservable due to the primary playback failure; do not infer fifteen
independent root causes. Exact symptoms, output device and error strings not
provided. CI success does not establish audible playback.

Static review confirms a malformed extension regex in importSound (matches
literal backslash rather than a filename dot), and manual preview waits on
IndexedDB before scheduling built-in tones. Storage open/transaction requests
lack deadlines. Preview disables automatic audio; settings changes stop preview.
These are concrete defects or risks, not proof of a universal root cause.
Prioritize storage-independent audible test, visible diagnostic errors, correct
extension validation and bounded asset lookup before downstream validation.
No merge or production activation. Preserve approved non-audio modules.
