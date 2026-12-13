# QR-027 visuals and L1–L4 follow-up — 2026-12-08

Reviewed a528125da3da465d0fc77d690bc9d0f4349470eb. CI 48097626610
checks/windows-build successful; artifact 16183284260 (259252387 bytes).
Claude reports 529 passed / 1 skipped. Targeted static inspection only;
no independent execution, visual performance test, Windows or live chat.

L1 exact-session reward expectation and transaction recheck accepted.
L2 monotonic app clock and mapped chat delay accepted for ordinary running
sessions. Restart reanchors to wall time, so ambiguous persisted question
timing still needs explicit recovery/void policy; bounded delay alone
cannot prove no clock skew. Test restart with backward/forward wall jump.
L3 token reset, connection fences, same-snapshot reconnect suppression,
open-answer/explanation rejection accepted in normal path. Offset updates
before message validation, including arbitrary serverNow; restrict to
validated scoped snapshots/pongs, clamp countdown to original duration
and avoid increasing displayed remaining time due to offset jitter.
DTO validation is structural partial, not strict projection; enforce
exact public keys, four unique options, bounded crashed list and valid
phase combinations if extending hub inputs.
L4 current-segment cues accepted in direction. Terminal finish currently
returns podium only: final question's lock/elimination cues are omitted,
although the final battle can still render. Also abandon of an already
finished session stores status only, no abandon event, so producer may
return podium rather than end. Prefer session status and explicit terminal
presentation timeline; coordinate QR-044 rather than adding a player.
Music bed is persistent phase intent, not a fresh one-shot. Battle CSS
stagger and cue timing need common release boundary; do not pretend
single ship_eliminated cue is synchronized to every explosion. Audio
transport remains QR-044 responsibility.

Visuals: original SVG ships and procedural local PNG assets, bounded
40 raiders and reduced motion are sensible. Source inspection only;
owner acceptance of actual appearance/performance pending. Verify
final podium vs battle timing, 200 pilots/40 labels, new question during
battle, reconnect/refresh, reduced motion and OBS frame rate. No need
to repeat basic persistence review. L5 remains owner DEMO/real-bank
and controlled live chat testing; no actual ticket rewards until approved.

No economic changes requested in visual pass. Official gate false,
earning switches OFF; no main/develop merge. QR-044 remains separate.
