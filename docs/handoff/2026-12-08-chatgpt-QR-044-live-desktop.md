# QR-044 desktop live playback increment

Based on integration c3aedca (owner QUIZ! functional validation). Brings forward
the local audio preview and shared contract, with a read-only IPC audio frame.
Race released events, coin phase changes, giveaway banner/phase changes and
current quiz cues feed a single opt-in desktop Web Audio player. Initial
attachment suppresses historic one-shots. Music currently consists of repeated
short original synthesized motifs, not finished tracks. No OBS audio source
or custom import yet. User must enable desktop audio in Audio and Sound.
Do not capture desktop audio twice in OBS. Existing visual sources are silent.

No economic changes, no official gate change. CI pending, no independent
Windows test. Remaining dedicated OBS authority, custom assets, production
sound design, exact battle/coin timing, preview routing and NOVA speech ducking.

## Custom sound increment

Fix race phase mapping (briefing is a phase, not RaceEventType). Restrict quiz
question music to QUESTION. Local per-cue MP3/WAV/OGG import via file picker,
20 MB limit, decode validation, max ten minutes and stereo, IndexedDB storage,
restore original. No upload or arbitrary file paths. Custom music plays once
per phase for now; continuous looping and dedicated OBS routing remain pending.
No claim of successful CI or physical playback yet.

Custom music buffer sources now loop while their phase is active. Mixer
changes reset live playback to apply new levels and suppress old events.
Physical playback and CI still need validation; OBS uses desktop audio capture
only at this checkpoint, not a dedicated browser audio source.

## Interface audio

Optional UI module (default 0%), click/navigation and actual success/error toast
cues, rate limited. Uses the same desktop player and mixer, no game action.
Desktop capture includes these sounds when enabled; disable UI for stream-only
game audio. Custom one-shots are bounded to ten seconds; music loops are not.
No dedicated OBS routing or NOVA speech signal implemented in this increment.

## NOVA ducking and OBS capture

Audio frames request nonblocking, generation-fenced status sampling from the
existing authenticated NOVA bridge. Only a fresh positive speaking observation
reduces the music bus to 25%, with a smooth gain change. Unknown/offline or
stale observations restore the normal level. Sampling is approximate, not
sample-accurate voice detection. SFX and notifications are unaffected. The
preference is independently configurable. OBS can use Windows application
audio capture or desktop capture (not both); visual sources remain silent.
Dedicated browser audio output still pending. No physical test or CI claim.
