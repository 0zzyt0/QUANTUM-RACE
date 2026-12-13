# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Use GitHub's private vulnerability reporting ("Security" tab → "Report a vulnerability") on `0zzyt0/QUANTUM-RACE`. Include steps to reproduce and the affected version. We aim to acknowledge within 7 days.

## Supported versions

Only the latest release and `develop` receive fixes during alpha/beta.

## Security model (summary)

- **Secrets:** no client secret is embedded (Twitch Device Code Flow, public client). OAuth tokens will be stored with the OS credential store via Electron `safeStorage`. Never commit `.env`, databases, logs or tokens.
- **Renderer isolation:** context isolation, sandbox, no Node integration, CSP, single validated IPC entry point that accepts only the top frame of the app's own window at its exact URL. Sensitive actions require a native confirmation dialog from the main process; reward-rule changes show the exact before → after values computed in the main process (QR-031); all IPC calls are serialized.
- **Local services:** the planned local API/overlay server binds to `127.0.0.1` only; integrations need authentication and replay protection; overlays are read-only and never receive unrevealed seeds.
- **Untrusted input:** Twitch usernames, display names and chat messages are treated as untrusted (control characters stripped, length-bounded, never rendered as HTML).
- **Draw seeds:** generated with `node:crypto`, stored sealed with Electron `safeStorage` (Windows DPAPI); never sent to the renderer, overlays or logs before the reveal.
- **Integrity:** append-only ledgers and a hash-chained audit log, enforced by SQLite triggers with `recursive_triggers` ON, duplicate-key refusal against `INSERT OR REPLACE`, and exact-integer type checks; databases with invalid stored values are refused on open (QR-030). The chain is **tamper-evident, not tamper-proof**: someone with full control of the machine can rewrite the database. That is why draw commitments are also published externally (Twitch chat, Discord and GitHub).
- **Randomness:** `Math.random()` is forbidden by lint. The official draw will use `node:crypto` plus a public drand round under a pre-published rule (Phase 3). A local-only commitment cannot fully prevent an operator from abandoning a draw; every committed, completed and cancelled draw stays visible in the public history.
- **Privacy:** viewers are identified internally by Twitch id (never published). By owner decision (ADR-0007) public draw records list participants by their **Twitch login** with their ticket count; once published they cannot be fully withdrawn, so the official rules must say so. No hidden fingerprinting, no scraping.
- **OBS overlays (QR-017, ADR-0009):**
  - The server binds to 127.0.0.1 only and checks the Host header on every request (DNS rebinding).
  - It is read-only: GET/HEAD and a ping-only WebSocket. There is no CORS, and pages carry a strict CSP.
  - WebSockets need the 32-byte access key and an exact same-origin `Origin`.
  - The full race input (it contains the winner) goes only to the authenticated race source. HUD sources get a redacted live state; commentators get events only when their time comes.
  - Logging is off so the key is never written to logs. The key can be rotated from the app.
- **NOVA AI commentator (QR-018, ADR-0010):**
  - It listens to the race with the HUD scope only, so it never holds the plan, future events, the winner before the reveal, seeds, the verification file, Twitch ids or OBS keys.
  - QUANTUM RACE writes every line from fixed tables; pilot names are stripped of control/invisible characters and braces and inserted in a single pass. No AI model receives race data.
  - The NOVA pairing key is write-only from the UI, stored sealed with `safeStorage` in an owner-only file (never in plain text: without secure storage it is kept in memory for the session only), and sent only to `127.0.0.1`; changing the port needs a native confirmation (QR-038).
  - The bridge can only speak or stop speaking: no keyboard or game control.
- **Twitch events (QR-036, ADR-0012):**
  - Every EventSub notification is applied with a durable, append-only receipt in the same transaction as its effect: a message id is processed at most once, also across restarts.
  - Only the real database receives real events.
  - Viewers are keyed by Twitch user id, and anonymous gifts are never attributed.
  - Gaps are not replayed.
  - Tokens stay in the main process; the header gets only fixed state categories.
  - **Event time and fencing (review E1–E3).**
    - Effects are judged at the event's send time against the audited switch history.
    - Stale work is dropped. Stale means work queued for a previous database, account/channel or feed generation, re-checked inside the write queue.
- **Chat bot and presence (QR-012/013, ADR-0013):**
  - Chat text is untrusted. Commands are parsed against a fixed list.
  - Replies never include private data and are sent by the bot account only.
  - Economic commands and presence credits work only on the real database, behind the earning switches. Those switches are OFF by default.
  - Presence uses only Twitch's chatter list. There is no fingerprinting or scraping.
- **NOVA key storage (review N3):**
  - A sealed key is opened only while the OS secure storage is available.
  - A sealed record found without it is deleted; there is no weak fallback.
  - Keys that were ever stored in plain text are flagged for rotation.
