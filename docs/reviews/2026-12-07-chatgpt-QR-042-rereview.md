# QR-042 second cross-review — 2026-12-07

Reviewed a75a7e7d432ae7e71198bcdccbdb06e3ec11c071. Windows artifact 16086055697,
CI 47875299537. Claude reports 460 passed / 1 skipped and real Chromium smoke.
Owner basic Windows OBS validation was on the preceding delivery.
Static inspection only; no new tests executed independently.

O1 accepted: bounded stale display and heartbeat timeout.
O2 accepted for normal running presentation and improved client sequencing;
O3 accepted for ordinary same-role sign-in changes and normal preemption;
O4 accepted: corrected URL and built browser smoke coverage.
No gameplay or visual redesign requested.

Residual edge cases to track, not a reason to repeat the owner's basic test:

- T2: contextKey(bot) includes only bot generation, not broadcaster generation.
  A broadcaster disconnect/reconnect of the same identity between bot context
  observations can restore the same bot scope. Include both authorization
  generations in bot scope; test same broadcaster reconnect while bot remains
  signed in, deferred send, and presence/feed fences. Ordinary refresh must
  remain valid. Observed-loss polling alone is not a full lifecycle signal.
- Clock consistency: hub is monotonic, but coinChatPending due and openCoin
  presentation guard still use Date.now. A forward clock jump can release
  chat or permit a new round before hub animation ends. Align both with
  hub presentation timeline (or monotonic shared clock) and test.
- Restart with wall clock behind old endedAt is inherently ambiguous; clamping
  to now can replay stale visuals after reboot. Prefer fail-closed blank for
  ambiguous recovery; no payout retry. Track bounded clock recovery.
- Reconnect same epoch with unchanged seq after a stale blank can ignore the
  initial snapshot until next broadcast; consider explicit fresh connection
  snapshot semantics. This is a presentation edge, not economic duplication.

QR-042 basic functional acceptance recorded; residual lifecycle work can be
handled with T2/QR-043 integration rather than blocking the UI redesign.
Keep production earnings and official draws gated. QR-043 is newly queued,
not included in this installer. No merge to develop/main.
