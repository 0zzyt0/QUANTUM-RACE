# QR-042 — Heads or Tails OBS overlay

Owner request, 2026-12-07. Proposed implementation owner Claude; claim before coding.
Integrate with existing QR-017 OBS section and local overlay server, not a separate
application or manually maintained HTML file. Preserve QR-034 majority voting.

## Acceptance criteria

- Add a dedicated "Cara o Cruz / Heads or Tails" source row in the existing OBS
  settings/page, with actual generated local browser URL, copy and preview controls,
  source status and 1920×1080 recommended dimensions. Keep existing race/HUD URLs.
- Transparent responsive browser page, futuristic holographic blue/gold UEE and
  red/gold Vanduul panels. Reuse the approved 512 px gold coin face assets.
- Show live count and percentage on both sides, total unique voters, countdown,
  chat instructions !cara / !cruz, reward amount and QP/tickets type. Percentages
  use authoritative accepted unique votes; zero votes = 0% / 0%. Never count
  duplicate votes, changed votes or subscription weights.
- At voting close freeze final aggregates. Spin the coin for exactly 10 seconds
  on a server-owned presentation timeline, then land on the majority side.
  This is a cinematic majority result, not a random toss. Avoid fake outcomes:
  tie, no votes, cancellation or failed payout must display their true status.
- Result displays the winning side and actual number of credited viewers and
  reward per viewer, only after successful atomic settlement; show for 10 seconds
  (implementation default, configurable later) then clear to transparent idle.
- Animation is presentation only; never perform or repeat payouts from OBS.
  Persist or reconstruct presentation phase and absolute timestamps on reconnect,
  use monotonic elapsed time in browser, never restart a full spin on refresh.
  A completed round must not be replayed as a new reward. Define safe behavior
  across app restart and demo/production switch.
- Reuse local authenticated read-only overlay transport, separate coin scope/key
  if required by existing security design; no privileged IPC, vote submission,
  private viewer identities, tokens, economy mutation or control commands.
  Publish sanitized aggregates only. Live percentages inherently reveal majority;
  do not claim cryptographic concealment of coin winner. No early final reward
  announcement before the 10-second presentation completes, including chat if
  practical; keep payout truth independent of presentation.
- ES/EN labels, browser source works without desktop page open, no page refresh,
  transparent idle, safe disconnect and reconnect, reduced-motion alternative
  retaining the same timing. No NOVA dependency.
- Add deterministic tests for both sides, tie/no votes, cancellation, payout
  failure, duplicate votes, exact 10-second boundary, refresh at 4/9/11 seconds,
  stale rounds, mode isolation, read-only scope and actual OBS source smoke test.
  Validate Windows packaged startup and CI. Owner tests OBS on Windows before
  production earnings enabled. Keep existing official draw gates unchanged.

Branch suggestion: feature/claude/QR-042-coin-obs-overlay, integrate via QR-035
after review. Do not merge develop/main. No implementation claimed in this handoff.
