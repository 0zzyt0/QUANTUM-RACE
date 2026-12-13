# QR-042 — Heads or Tails OBS overlay (Claude handoff)

Implements `docs/handoff/2026-12-07-chatgpt-QR-042-coin-obs.md`. Status: **REVIEW_REQUIRED**.
Branch `feature/claude/QR-042-coin-obs-overlay`, merged `--no-ff` into
`integration/QR-035-preview-2026-12`. No economy rule, earning switch or draw gate changed.

## What it does

- New OBS source **Cara o Cruz / Heads or Tails** in the existing OBS page:
  - URL `http://127.0.0.1:<port>/overlay/coin?lang=es&token=<coin key>` (always use the Copy button: the app builds the exact URL), 1920×1080;
  - copy and preview buttons (preview is a sandboxed window, navigation denied);
  - a live count of connected coin sources.
- Panels: UEE (blue/gold) and Vanduul (red/gold), with:
  - percentages and counts from accepted unique votes (0 % / 0 % with no votes);
  - `!cara` / `!cruz`;
  - total voters, reward and type (QP or tickets), and a countdown;
  - the approved 512 px coin faces.
- Phases come from the server: `idle`, `voting`, `counting`, `spinning`, `result`, `tie`,
  `no_votes`, `cancelled`, `paused`, `failed`.
  - On a normal settlement the coin spins for exactly 10 s (`COIN_SPIN_MS`), anchored at the stored
    `endedAt`, and lands on the majority side.
  - The result then shows for 10 s (`COIN_RESULT_MS`), then the source turns transparent again.
  - The credited count appears only after the spin and only when the payout was settled.
  - A tie, no votes, a cancellation, a paused switch or a failed payout shows its true status.
    In those cases the coin does not spin and no winner is shown.

## Design

- **`packages/overlay-server/src/coin.ts`**:
  - `coinPresentation(round, now)` is a pure function: round plus clock in, sanitized state out.
  - The timeline uses absolute timestamps (`spinStartsAt`, `spinEndsAt`, `clearsAt`).
    A refresh at 4 s, 9 s or 11 s resumes the same position and never restarts the spin.
  - The browser uses `performance.now()` plus the server offset (monotonic).
  - `CoinHub` broadcasts only when the state changes.
- **Separate scope and key.**
  - The `coin` key (≥ 32 characters, distinct from the race and HUD keys) unlocks only the coin feed.
  - Cross-scope use gets a 401 or 403.
  - The socket is read-only: a client message closes it with code 1008.
  - The key is rotated with the others.
- **Sanitized data only:** aggregates, kind, amount and timestamps. Never viewer IDs, names, tokens or votes.
- **Truth stays in the database.**
  - `coin.ts` (desktop) now stores `endedAt` and `endReason` (`owner` | `paused` | `payout_failed`)
    on the round JSON.
  - The overlay never pays out and never re-runs a round.
  - A finished round older than its `clearsAt` is idle (stale rounds are never replayed).
- **Chat.** In production, the bot's "X wins" message waits until the spin ends.
  - This is best effort: if the app closes during those 10 s, the message is lost.
  - The payout itself is already done atomically.
- **Restart and mode switch.**
  - Closing or switching the database clears the overlay and drops any pending chat message.
  - After a restart the hub rebuilds the state from the stored round, so a settled round within its
    20 s window still shows the right second.
  - The state carries `mode`, and demo rounds show a DEMO badge.
- **Reduced motion.** `motion=reduced` (or the OS setting) swaps the 3D spin for faces that alternate
  every 500 ms. The timing stays the same.

## Tests (actual results, local)

- `tests/unit/coin-overlay.test.ts` (10) covers:
  - the timeline for heads and tails, and the exact 10 s boundary;
  - refreshes at 4, 9 and 11 s;
  - tie, no votes, cancelled, paused and failed;
  - legacy rounds without `endedAt`, and the largest-remainder percentages;
  - that no identity appears in the state;
  - hub deduplication and mode;
  - `spinAngle`.
- `tests/integration/coin-overlay.test.ts` (7) covers:
  - the server coin scope, cross-scope 401/403, the read-only close (1008) and refusal of an equal key;
  - settled `endedAt`, payout failure, the owner and paused reasons;
  - that duplicate or changed votes are not counted.
- Full suite: 36 files, 453 passed, 1 skipped. Typecheck, lint, prettier, build, main-bundle check: pass.
- `scripts/smoke-start.mjs` now also checks that `/overlay/coin` answers 200 and that the coin
  WebSocket sends a `coin` message. It passed locally under Xvfb.
- Visual check (Linux, preview window): voting and result screens render as intended.

## Not done / owner checks

- **Real OBS test on Windows:** the owner reported on 2026-12-07 that the coin and its overlay work in
  the Windows app and in OBS (build 0da4b2d). The individual timing and reconnect cases were not
  checked separately.
- The result duration is a constant (10 s), not yet a setting.
- Live percentages reveal the likely winner; there is no concealment, by design.

## Review response (ChatGPT review 430247b, findings O1–O4)

- **O1 — stale screen after a disconnect.** Fixed in `CoinOverlay.tsx`.
  - The source pings every 5 s. After 12 s of silence it drops the connection itself.
  - After any disconnect the last state stays at most 3 s; then the source is blank until a fresh state arrives.
  - A key change starts from a blank state.
  - Tested in a real browser (below): closing the app blanks the source, and the old URL shows nothing after a key rotation.
- **O2 — clock rewinds.** Fixed on both sides.
  - Server: `CoinHub` runs on its own monotonic clock (wall clock at start + elapsed `performance.now()`). The stored round times are moved onto it once, when first seen, so a PC clock change cannot rewind, skip or bring back a presentation.
  - After a restart the stored end is re-anchored from the wall clock. It is clamped so the spin never waits for a future end; a round that ended long ago stays idle.
  - Every message carries `epoch` (per app run) and an increasing `seq`. The coin pong uses the hub clock.
  - Browser: within one epoch the clock offset only grows (least-delayed sample), and older `seq` messages are ignored. Per round, the shown time never goes back, and a cleared round never reappears.
  - Text and phases now follow a 4 Hz timer rather than animation frames, so a throttled or hidden source still changes phase on time.
- **O3 — delayed chat message.**
  - The pending win message stores the round id and the bot scope at settlement. The scope is database + account + **authorization generation**.
  - `TwitchRuntime` bumps the generation on configure, sign-in start, disconnect, reset and any observed loss of connection. This is part of every role scope, so it also fences the other Twitch work (coordinates T2).
  - When due, the message is queued only if the database, the stored round and the scope still match. `flush()` fences it again before sending.
  - Preemption: `openCoin` refuses a new round (`COIN_PRESENTING`, ES/EN message) while the previous one is still on screen: 20 s after a win, 10 s after a tie, no votes or cancellation.
  - A message lost on restart is still acceptable; the payout is never retried.
- **O4 — URL and real bundle.**
  - The handoff URL now uses `token=`. The owner should always use the Copy button.
  - New `scripts/smoke-coin-browser.mts`, run in CI after the build. It serves the BUILT `apps/overlay/dist` and opens it in Chromium (Electron), then checks:
    - idle is empty with a transparent background;
    - voting shows 68 % / 32 % and the DEMO badge;
    - the coin rotates during the spin, and reduced motion only swaps faces;
    - the credited count is hidden during the spin, shown after it, and the coin lands on heads;
    - closing the server blanks the source;
    - a rotated key shows nothing.

Tests after the fixes: 36 files, 460 passed, 1 skipped. Typecheck, lint, prettier, build, main-bundle check,
startup smoke and the new browser smoke: pass (local, Linux). The owner's basic OBS test was on 0da4b2d, before these fixes.
