# QR-042 cross-review — 2026-12-07

Reviewed 0da4b2d32291b60ee5cbe99aeaa75a951f4ffc3a. CI 47864734111
success; Windows unsigned artifact 16081355474. Claude reports 453 passed,
1 skipped, including 17 new overlay tests. PR #47 remains draft, unmerged.
Static inspection only; no independently executed tests or Windows OBS run.

## Accepted on source inspection

Separate coin key and token-derived scope, cross-scope refusal, loopback
transport and read-only socket (ping permitted, commands closed 1008).
Sanitized aggregates exclude voter identity. Approved face assets reused.
Integer percentages and stored majority determine landing; no payout path
from overlay. Pure timeline gives 10 s spin and 10 s result anchored at
endedAt, tie/no votes/failure do not fake a win. Normal refresh reconstructs
elapsed spin. Mode switch clears hub; old rounds without endedAt stay idle.
No changes requested to core first-vote-only majority or reward rules.

## Targeted follow-up findings

- O1 (P1, disconnect): useCoinFeed sets connected=false on close but leaves
  state intact, and CoinOverlay ignores connected. A disconnected open round
  has clearsAt=null, so the browser can show stale voting/countdown at zero
  indefinitely, even after app shutdown or key rotation. Clear state on
  disconnect/token change or after a short heartbeat timeout, reconnect
  transparently and accept fresh state only. Test live browser close, idle,
  reconnect and key rotation, not just pure presentation.
- O2 (P1, clock): browser performance.now is monotonic, but offset is replaced
  on every server message/pong based on Date.now. Server wall-clock jumps or
  delayed packets can rewind/skip spin and resurrect expired state. Maintain
  monotonic per-round presentation progress, reject stale samples and use
  monotonic elapsed anchor in running process, with bounded restart recovery.
  Do not reset progress on heartbeat. Test backward/forward clock jump,
  delayed messages, browser refresh and transition timing. Normal 10-second
  arithmetic is accepted; exact physical duration is not independently proven.
- O3 (P1, delayed chat): coinChatPending stores only DB object, due time and
  text, not round or verified Twitch session scope. Reauthorization of same or
  different account before due can send old announcement in new context.
  Capture round ID and authorization generation at settlement, fence before
  enqueue and send (coordinate T2), drop on disconnect/reset/new context.
  Opening a new round during prior spin/result can replace presentation while
  prior announcement is pending. Either prevent new round until presentation
  completes, or explicitly handle preemption and suppress stale messages.
  Test delayed send, mode change, reconnect, new round, restart and payout
  failure. Best-effort lost message on restart is acceptable; never retry payout.
- O4 (P2): handoff URL example uses key= while actual preview and websocket
  use token=. Correct documentation to match generated source URL. Owner should
  use copy URL rather than hand-build it. Confirm full browser test actually
  renders the production bundle, and test reduced-motion and transparent idle.

Disposition: QR-042 core read-only isolation and majority timeline accepted
on static inspection; targeted presentation/lifecycle fixes and owner OBS
Windows smoke test remain. No official giveaways, real earning switches remain
OFF. Result duration remains 10 seconds default. No merge to develop/main.
