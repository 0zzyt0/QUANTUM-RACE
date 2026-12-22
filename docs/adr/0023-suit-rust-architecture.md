# ADR-0023 — SUIT - QUANTUM PLAY! Rust architecture and agent boundaries

- Status: **Accepted** (2026-12-14). Claude drafted it, ChatGPT reviewed it, and the owner approved it together with merging #84.
- Task: SQP-000. Channel: [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81).
- Scope: the new Rust/Tauri 2 application only. QUANTUM PLAY v1.0.1 (Electron) and ADR-0001…0022 stay unchanged for v1.

## Implementation snapshot — 2026-12-21

At [eaa81a8](https://github.com/0zzyt0/QUANTUM-RACE/commit/eaa81a8238188617e237fcfe4ed63f0291924e64), the sections below describe the accepted target. The following differences matter when choosing where to work.

- The eight crates are `suit-core`, `suit-db`, `suit-economy`, `suit-commands`, `suit-twitch`, `suit-games`, `suit-giveaway` and `suit-overlay`. The Tauri host lives in `apps/suit-desktop/src-tauri`. OBS pages live in `apps/suit-overlay`. The UI packages are `suit-ui` and `suit-renderers`.
- Coin and Race have engines in `suit-games`. The proposed common `Minigame` trait and separate `suit-obs`, `suit-discord`, `suit-backup`, `suit-audio` and `packages/suit-protocol` do not yet exist. See [ADR-0024](0024-quantum-race-protocol.md) for the current Race contract.
- The Race console is a preview. Quiz, Mining and DataHack lack their Rust engines. The giveaway selection engine still needs persistence, wallet integration and host controls. Data import and Windows distribution for SUIT remain pending.

See [development status](../../DEVELOPMENT_STATUS.md) for subsequent changes.

## Context

The owner asked for **SUIT - QUANTUM PLAY!**, a Rust port and extension of v1.0.1 that ships as a Windows NSIS installer. The sources are the owner's brief, roadmap and prompt, recorded in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81) and WORK_LOG.md on 2026-12-14. Claude and ChatGPT work in parallel. This ADR fixes the boundaries **before** feature work, so that each agent can build against agreed interfaces.

Owner decisions this ADR relies on (2026-12-14):

- The port lives in this repository.
- Viewer wallets exist only for followers. Non-followers can join only giveaways marked Public.
- Quarantine and the blacklist are separate features.
- The monthly giveaway uses an OS CSPRNG with **no committed seed** and logs the result.
- Paid multipliers are wanted: subscriptions, hype train, bits and gift bonuses.
- Ships keep the v1 names.
- Quarantine notices fall back to chat when a whisper fails.
- Anyone may join a **Public** giveaway; everything else needs at least follower status. A quarantined viewer cannot use QC or Tickets and cannot join any giveaway, public ones included.
- `!canjear N` takes N × 1000 QC and gives N Tickets (`!canjear 5` → −5000 QC, +5 Tickets). The price is `tickets.giveawayQpPerTicket` in the reward rules (v1 default 1000).

## 1. Repository layout

```text
Cargo.toml                 # [workspace] + [workspace.dependencies]; the pnpm workspace stays as is
crates/
  suit-core/               # ids, clock, error type, domain events, config types   (claude)
  suit-db/                 # pool, migration runner, integrity checks, repositories (claude)
  suit-economy/            # wallet API, earning rules, eligibility, quarantine     (claude)
  suit-commands/           # chat parser, aliases, cooldowns, replies (pure)        (claude)
  suit-twitch/             # irc (claude) · auth, helix, eventsub (chatgpt)
  suit-overlay/            # axum HTTP + WebSocket hub for OBS browser sources      (claude)
  suit-games/              # Minigame trait, lobby, safety delay (claude);
                           #   coin, quiz, race (claude) · mining, datahack (chatgpt)
  suit-giveaway/           # monthly/public giveaways, OS-RNG draw, log           (chatgpt)
  suit-obs/                # obws control, scene/source management, alert config   (chatgpt)
  suit-discord/            # notifications (webhook first)                         (chatgpt)
  suit-backup/             # VACUUM INTO backups, restore, schedule                (chatgpt)
  suit-audio/              # rodio mixer, custom tracks                            (chatgpt)
apps/suit-desktop/         # pnpm package @quantum-race/suit-desktop
  src-tauri/               # Tauri 2 app: state wiring, #[tauri::command]s per domain
  src/                     # React UI (gemini); src/ipc/<domain>.ts per backend owner
  src/ipc/                 # typed command wrappers, one file per domain           (backend owners)
packages/suit-ui/          # SUIT design system                                    (gemini)
packages/suit-renderers/   # PixiJS v8 overlay renderers                           (gemini)
packages/suit-protocol/    # TS types generated from Rust by ts-rs                 (generated)
apps/suit-overlay/         # OBS browser-source pages; visuals (gemini), protocol (claude)
tools/suit-schema-fixture/ # dumps the v1 schema for the parity test
apps/overlay/, packages/ui/, locales/  # v1 only, off limits for SUIT
```

- **Ownership:** each crate has one owner, shown in parentheses above. Another agent changes it only after a `TAKE` in #81, and the critical changes need cross-agent review (AGENTS.md §5).
- **`suit-twitch` is shared** and split by module: `irc` belongs to Claude, while `auth`, `helix` and `eventsub` belong to ChatGPT. Each module exposes its own items from `lib.rs`.
- **Frontend and visual systems belong to Gemini** (owner decision, 2026-12-14). Gemini owns:
  - `apps/suit-desktop/src/` presentation: `App.tsx`, `components/`, `pages/` and `styles.css`;
  - the new `packages/suit-ui` (SUIT design system);
  - `packages/suit-renderers` (PixiJS v8 renderers for the minigames, shared by OBS and the desktop previews);
  - the visual side of `apps/suit-overlay` (the SUIT OBS pages);
  - original ship and pixel-art assets.
- **Off limits for SUIT:** `packages/ui`, `apps/overlay` and `locales/` stay v1-only and unchanged, because v1 imports them.
- **UI contracts.** Each backend owner (Claude or ChatGPT) writes `apps/suit-desktop/src/ipc/<domain>.ts` (command wrappers and DTO types) and gives a short UI spec in its handoff: fields, actions, states and errors. Gemini builds the page. A backend owner adds or edits a page only after a `TAKE` in #81.
- **Locales.** `apps/suit-desktop/src/locales/{es,en}.json` have one top-level key per domain. Each agent edits only its own keys.
- **Overlay protocol.** Claude generates TS types for the overlay envelope, each view's payloads and each `public_state()` from Rust with ts-rs, into `packages/suit-protocol`. They are the single source of truth for both sides.

## 2. Dependency baseline

These are pinned in `[workspace.dependencies]` and checked on crates.io on 2026-12-14. An upgrade needs a `TAKE` in #81.

| Area               | Crates                                                                               |
| ------------------ | ------------------------------------------------------------------------------------ |
| Tauri              | tauri 2.13, tauri-build 2.8, tauri-plugin-single-instance 2.5, tauri-plugin-log 2.10 |
| Runtime and DB     | tokio 1.54, sqlx 0.9.1 (`sqlite`, `runtime-tokio`, `macros`)                         |
| Twitch             | reqwest 0.13 (Helix, OAuth); tokio-rustls 0.26 + rustls-platform-verifier 0.7 (IRC)  |
| Other integrations | obws 0.15, serenity 0.12.5, axum 0.8 (`ws`), tower-http 0.7, rodio                   |
| Utilities          | rand 0.10, keyring 4.2, serde 1, serde_json 1, thiserror 2, tracing 0.1              |

**Not used:**

- `tauri-plugin-sql`. The renderer is untrusted (AGENTS.md §3) and never runs SQL.
- Bevy and Chuot for the overlays: minigames render as browser sources (§8).

## 3. Data: compatibility, location and import

### Opening a database

The open sequence copies v1 `openDatabase` exactly:

1. Check the environment binding on an existing file.
2. Apply the pragmas: WAL, `foreign_keys=ON`, `recursive_triggers=ON` (verified after setting), `busy_timeout=5000` and `synchronous=NORMAL`. They are applied to **every pooled connection** through `SqliteConnectOptions::pragma`.
3. Run `quick_check`.
4. Take a pre-migration backup with `VACUUM INTO`.
5. Apply the pending migrations.
6. Bind the environment if the file is new.
7. Run `assertStoredValues`.

### Migrations

- Migrations 0000–0025 are copied **byte for byte** from `packages/database/drizzle/*.sql`. They are embedded with `include_str!`, split on `--> statement-breakpoint`, and each one is applied in a single transaction with `sqlx::raw_sql`. Applied migrations are recorded in `database_migrations` (id, applied_at). `sqlx::migrate!` is not used.
- From 0026 on, migrations exist **only** in `crates/suit-db/migrations/`. The v1 schema is frozen at 0025: a v1 hotfix that needs a migration must be coordinated in #81 first.
- **Parity test:** a test applies 0000–0025 with the Rust runner and with the TypeScript build to empty databases, then compares `sqlite_master` (tables, indexes and triggers). Any difference fails CI.

### Data folder

SUIT uses its **own** data folder, under the Tauri app data dir: `data/suit.sqlite` and `data/suit.demo.sqlite`. It never opens the v1 files (`%APPDATA%\QUANTUM RACE\data\quantum-race*.sqlite`) in place, because two apps writing to the same file is unsafe.

A Settings action, **Import from QUANTUM PLAY v1**, does the following:

- makes an online copy of the v1 file, keeping the original untouched;
- runs the integrity checks;
- keeps the demo/production binding;
- then applies 0026+.

### Live Twitch in both profiles (owner decision, 2026-12-14)

Live Twitch runs in **Demo and Production alike**: account pairing, the chat bot, whispers and EventSub. The owner wants Demo to support realistic tests from the real chat.

Isolation comes from the data, not from switching features off:

- each profile has its own database file;
- each has its own Twitch config (`twitch.demo.json` / `twitch.production.json`);
- each has its own credential-store entry (`suit.twitch.v1.<profile>.<clientId>`).

Demo chat commands therefore move only demo balances. Production-only gates that protect real value stay as they are, for example official giveaways and the wallet activation marker.

### Errors

`suit_core::Error { code, message, details }` reuses the v1 `DomainError` codes: `INVALID_ARGUMENT`, `INTEGRITY_ERROR`, `DEMO_ONLY`, `PRODUCTION_ONLY`, `NOT_FOUND`, `CONFLICT`, `DUPLICATE_EVENT`, `NEGATIVE_BALANCE`, `INSUFFICIENT_QP` and so on. New codes in SUIT: `NOT_FOLLOWER`, `QUARANTINED`, `BLACKLISTED`, `GAME_ACTIVE` and `LOBBY_CLOSED`.

## 4. Economy and wallet API (`suit-economy`)

### QC and Tickets

- **QC** is the unified v1 QP: `quantum_balances.giveaway_qp + loyalty_qp`.
- **Tickets** come from the permanent wallet, `ticket_wallet_transactions`.
- SUIT requires an audited `wallet.production_activated` marker on production files. If an imported file has no marker, the import runs the ported v1 wallet activation, with backup and audit.
- **Owner of the activation port:** Claude, with ChatGPT as reviewer, since ChatGPT wrote QR-065.

### Wallet operations

Every operation runs on a caller-supplied connection or transaction, so a game or giveaway can compose several operations atomically. Each public operation opens its own savepoint: on a plain connection it is all-or-nothing, and inside a caller's transaction a failed operation is undone while nothing becomes final until the caller commits:

```rust
// `user` is the internal `users.id`; `conn` is the caller's connection or transaction.
pub struct Op<'a> { pub event_id: &'a str, pub actor: &'a str, pub source: &'a str, pub reason: Option<&'a str>, pub at: Millis }
pub enum Applied { Applied, Duplicate }   // replay with same event_id is a no-op, a conflicting replay is an error

credit_qc(conn, user, amount, op)                      -> Result<Applied>    // giveaway bucket
debit_qc(conn, user, amount, op)                       -> Result<Applied>    // giveaway first, then loyalty;
                                                                             // rows `<event_id>:g` / `:l`, as v1
convert_qc_to_tickets(conn, user, n, event_id, actor, at) -> Result<Conversion> // v1 `redeemWalletTickets`
credit_tickets / debit_tickets(conn, user, n, op)      -> Result<Applied>
balances(conn, user) -> Wallet { qc, giveaway_qc, loyalty_qc, lifetime_qc, tickets }
adjust_all(...)                                        // not built yet: comes with the operator tools
```

- `op.source = "admin_adjustment"` marks an audited manual correction by the streamer: it needs a reason (3+ characters), skips the eligibility gate and the earning switches, and writes a `qp.manual_adjustment` audit entry per bucket row, as v1.
- SUIT seeds the v1 default reward rules, with permanent unified QP, into a file that has none (`ensure_rules`).

### Eligibility gate

One function decides every earning and participation check:

```rust
pub enum Purpose { Earn, Spend, Minigame, Giveaway { public: bool }, WalletQuery }
pub enum Verdict { Allowed, AllowedAsGuest, NotFollower, Quarantined, Blacklisted }
eligibility(conn, user, Purpose) -> Result<Verdict>   // Verdict::require() maps refusals to error codes
```

- **Checks run in this order:** blacklist, quarantine, follower status. The check runs **inside the same transaction** as the write it guards.
- **Allowed exceptions:**
  - `WalletQuery` is allowed in quarantine (`!cartera`);
  - `Giveaway { public: true }` returns `AllowedAsGuest` to non-followers. Blacklisted and quarantined viewers stay excluded even from public giveaways.
- **Blacklist:** silent, no reply. It blocks earning and participation. It extends v1 `earning_blacklist_v1`.
- **Quarantine:** stored in the append-only `suit_viewer_quarantine_events` table (SUIT migration 0026) with audit. Objects created by SUIT migrations carry the `suit_` prefix. The newest row decides the state, and a trigger refuses rows that do not change it. It blocks earning (QC, tickets, sub and hype bonuses) and participation. Any command except `!cartera` gets a whisper, falling back to a chat reply, rate-limited to one per user every 10 minutes.

### Review amendments (ChatGPT, 2026-12-14)

- **Activation.** The ADR-0020 safeguards are kept: explicit activation review, verified backup, isolated rehearsal and the audited marker. A brand-new production file follows its own path: it is created already activated, with no legacy balances to transition.
- **Refunds** are compensating entries. They are paid even if the viewer has stopped following since entering.
- **Bulk adjustments** freeze their recipient set on the first attempt. Replaying the same event can never pay viewers who appeared later.

### Earning rules

All amounts are integers; multipliers are in basis points.

- **QC per minute:** a configurable base, multiplied for subscribers (T1 ×2, T2 ×3, T3 ×4) and doubled during an active hype train.
- **Bits:** bits × rate.
- **Gift subs:** a configurable QC bonus for the gifter. Anonymous gifts get none.
- **Follow:** a wallet is created on follow, and the bot announces it.
- **First run:** a silent sync of all followers and subscribers, even offline, followed by one notice.
- **Buckets:** SUIT credits go to the `giveaway` bucket, which is spent first. Legacy `loyalty` balances remain and are spent after it.

**Owner decision (2026-12-14, SQP-008).**

- The streamer chooses every QC amount in Settings: QC per minute and its interval, QC per bit, QC per gifted sub, and the Ticket price. Each save is a new audited reward-rules version (`reward_rules.updated`), so past credits keep the price in force when they happened. The sub and hype-train multipliers above stay fixed.
- Viewers earn QC **only while the stream is online**, never offline.
- **Redemptions** (`!canjear`) work only while live, with the app open. Offline, the bot answers that redemptions only work during the stream, and the receipt is `ignored`, because the frozen v1 receipt schema allows only applied, paused, ignored and demo. `!cartera` is not a redemption and keeps working offline.
- The stream state comes from EventSub `stream.online` / `stream.offline` plus a Helix check at start (ChatGPT, SQP-007 area). Until it is known, the stream reads offline.

### Invariants carried over from QR-057–065

Each one becomes an acceptance test in `suit-economy`:

1. Redemption (`!canjear`) and reservation (`!registrar`) stay separate.
2. Debits take the giveaway QP first, then loyalty. Positive unified manual adjustments go to the giveaway bucket.
3. A conversion writes both debits and the ticket credit atomically, checks replay across both ledgers, and rejects partial or conflicting events.
4. Integer bounds are exact (`<= 2^53-1`). Balances are never negative.
5. Resets are refused while reservations are active.
6. A refund is applied once and never counted as earnings.
7. Follower eligibility is checked at both ends of a presence interval. Gaps are skipped.
8. Paused or ignored events still persist a receipt.
9. Quarantine stays separate from the blacklist.
10. The audited activation marker is kept.

## 5. External events and deduplication

- **One input type.** Every external input becomes a `suit_core::Ingress { event_id, kind, twitch_user_id, sent_at, received_at, payload }`: IRC messages, EventSub notifications, Helix sync results and operator actions.
  - `event_id` comes from Twitch (the IRC `id` tag or the EventSub `message_id`), or is a UUIDv4 for operator actions.
- **Receipts:**
  - EventSub writes its `twitch_event_receipts` row (v1 table) **in the same transaction** as the effects. The outcome is decided first, including `paused` and `ignored`. Receipts are immutable (migration 0007), so if any write fails the whole transaction, receipt included, rolls back. A committed receipt never hides a failed effect.
  - IRC commands use the IRC message id as the `event_id` of their ledger writes, so a replayed message can't double-spend.
- **Event bus.** After a transaction commits, domains publish `suit_core::DomainEvent` (for example `BalanceChanged`, `FollowerSynced`, `QuarantineChanged`, `GameState`, `GiveawayState`, `Alert`) on a `tokio::sync::broadcast`. The UI bridge and `suit-overlay` subscribe; nothing is published before the commit.

## 6. Twitch boundary (`suit-twitch`)

| Module     | Owner   | Provides                                                                                                                                                                                                                                                                                                                                                  |
| ---------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`     | chatgpt | Device-code OAuth for the broadcaster and the bot. Tokens stored in keyring. `TokenSource: Send + Sync` with `bot_token()` / `broadcaster_token()` returning `Send` futures of `suit_core::Result<SecretToken>`. `SecretToken` has no `Debug` or `Serialize`. Refreshes are serialized and a 401 invalidates the token. Secrets never reach events or IPC |
| `helix`    | chatgpt | Follower and subscriber sync, `get_user`, `send_whisper(to, text) -> Result<WhisperOutcome>` (rate limits included), stream status                                                                                                                                                                                                                        |
| `eventsub` | chatgpt | WebSocket transport, subscriptions (follow, sub, resub message, gift, cheer, raid, hype train begin/progress/end), mapping to `Ingress`                                                                                                                                                                                                                   |
| `irc`      | claude  | `twitch-irc` client as the bot (uses `TokenSource`), outbound chat queue that survives rate limits, `say`, `reply_to`, mapping PRIVMSG to `Ingress`                                                                                                                                                                                                       |

`suit-commands` (Claude) routes commands. It calls `helix::send_whisper` for quarantine notices and falls back to `irc::reply_to`.

**Amendment (2026-12-14, SQP-004b).** `irc` is a small client over TLS (`tokio-rustls` with the same `aws-lc-rs` provider and platform certificate verifier as reqwest), not the `twitch-irc` crate. Version 6.2 named above does not exist (the latest is 5.0.1), and that crate copies the token into a plain `String` with no hook to report the exact rejected token. The own client keeps the token zeroized, calls `TokenSource::invalidate(rejected)` on a refused login, and is tested end to end against a local server. `suit-commands::ChatService` connects it to the router: replies go through `OutboundQueue`, quarantine notices go by `HelixWhisperer` and fall back to a chat reply only when the whisper surely failed. The auth and Helix modules likewise call Twitch through reqwest rather than `twitch_api` / `twitch_oauth2`.

## 7. IPC contract (Tauri)

- **Commands.** Typed `#[tauri::command]`s, named `<domain>_<action>` (for example `economy_get_global_balances`, `viewers_set_quarantine`). Each returns `Result<T, IpcError>`, where `IpcError` is the serialized §3 error. Inputs are validated in Rust; serde with `deny_unknown_fields`.
- **Capabilities.** The main window gets only `core:default` and our commands: no fs, shell, http or sql plugins. The CSP allows only `self`, plus the overlay server origin for previews.
- **Events.** Rust sends `suit://<topic>` events to the UI, mirroring `DomainEvent`.

## 8. Overlays (OBS browser sources)

- **Server.** `suit-overlay` listens on `127.0.0.1:8787` with the v1 `?token=` scheme, so existing OBS sources keep working.
- **Routes:**
  - `/overlay/<view>` serves the page;
  - `/ws?token=&view=` opens the WebSocket;
  - views include `balance`, `ranking`, `giveaway`, `alerts`, `banner`, `hangar`, `coin`, `quiz`, `race`, `mining` and `datahack`.
- **Message envelope:** `{ "v": 1, "type": "snapshot"|"event", "topic": "...", "seq": n, "at": ms, "payload": {...} }`. A full snapshot is sent on connect, and pages reconnect with backoff.
- **Keys and scopes (SQP-016).** One key per scope, at least 32 characters, all distinct, compared in constant time. The key decides the scope, and the requested view must belong to it:
  - `race`: race, hangar;
  - `hud`: balance, giveaway;
  - `coin`, `banner` and `quiz`: their own view;
  - `leaderboard`: ranking;
  - `subalerts`: alerts;
  - `mining` and `datahack`: their own view.

  The first seven are the v1 scopes. v1 `/overlay/leaderboard` and `/overlay/subalerts` redirect to `ranking` / `alerts`. Keys are stored per profile in `overlay.<profile>.json`.

- **Hardening (from v1).**
  - Loopback Host only (421), GET/HEAD only.
  - The WebSocket needs a same-origin Origin and is refused before the upgrade.
  - At most 32 pages.
  - Pages may only send `{"type":"ping"}` of up to 512 B.
  - Slow pages are closed with 1013 and resync from a snapshot.
  - The page CSP is v1's plus `font-src 'self' data:`, for fonts Vite inlines.
  - `serverNow` is stamped at send time.
- **Secrecy rule.** No overlay message carries a secret before its reveal: the DataHack word (only the masked form), the quiz answer, the mining nugget and Quantanium positions, or a giveaway winner before the draw is committed.
- **Rendering.** Minigames are web pages using PixiJS (pixel art, WebGL), driven by the Rust state machines. The Rust side is authoritative; the page never decides an outcome.

## 9. Minigames (`suit-games`)

```rust
pub trait Minigame: Send {
    fn id(&self) -> GameId;
    fn rules(&self) -> LobbyInfo;                                   // shown in the lobby
    fn on_join(&mut self, p: &Participant, now: Millis) -> Result<JoinOutcome>;
    fn on_command(&mut self, p: &Participant, cmd: &GameCommand, now: Millis) -> Result<Vec<Effect>>;
    fn on_tick(&mut self, now: Millis, rng: &mut dyn RngCore) -> Vec<Effect>;
    fn public_state(&self) -> serde_json::Value;                    // overlay-safe (see §8)
}
pub enum Effect { Payout{..}, Penalty{..}, Eliminate{..}, Announce{..}, Reveal{..}, Finished{..} }
```

- **One game at a time.** A `GameHost` (Claude) runs a single active game:
  - a timed lobby with an arcade intro, joined with `!unirse`; the entry fee in QC is charged through the wallet API and must be lower than the prize;
  - launch by the streamer;
  - a configurable safety delay after every timer;
  - effects applied in one transaction per tick;
  - refunds on cancellation.
- **Randomness.** Every random choice that decides a prize uses the OS CSPRNG: mining placement, race outcome and DataHack word selection. The coin is not random: the side with more votes wins (v1). Cosmetic randomness uses a seeded PRNG. Floating-point randomness is never used.
- **One game takes entries at a time** (SQP-047a). Every minigame is joined with the same `!unirse`, so `suit_games::lobby` decides which game may open: the Quiz runs alone, Cara o Cruz may run beside a Race, and every other pair is refused with `GAME_ACTIVE`. `lobby::open_lobby` tells the router which game `!unirse` joins. Entry fees use `suit_games::entry`: the charge is `<game>:<id>:fee:<user>` and its refund `<game>:<id>:refund:<user>`, each written once (the Quiz keeps its SQP-034 refund id).
- **Who may play.** Every minigame needs a follower (owner decision, 2026-12-14: "En el resto el rango mínimo es Seguidor"). Quarantined viewers cannot join, vote, pay an entry fee or receive a reward. Only public giveaways are open to non-followers (§10).
- **Stream drops (owner decision, 2026-12-16, [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7768640187)).** If the stream goes offline while a game is in progress, the game is cancelled: no winners, and every entry fee in QC or Tickets is refunded exactly once. Not every viewer could take part, so paying only those who joined before the drop would be unfair. Giveaways are not covered by this decision.
- **Per-game rules:**
  - **Coin (Cara o Cruz)**, ported from v1 `apps/desktop/src/main/coin.ts`:
    - The streamer opens a round with a reward in QC or Tickets (1–1,000) and a voting time of 10–180 s.
    - There is no entry fee. Viewers vote `!cara` or `!cruz`. A viewer's first vote counts; changes and repeats are ignored. A message sent outside the voting window never counts.
    - When voting closes, the side with more votes wins (majority vote as in v1, no random flip: owner decision, 2026-12-16, [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763189398)). Each voter on that side gets the **full reward** (owner decision, 2026-12-14). A tie or a round without votes pays nobody.
    - Rewards carry the time voting closed and the rules in force then. QC goes to the giveaway bucket; Tickets go to the wallet.
    - If that kind of earning was paused when voting closed, or is paused when the round settles (a late tick or a retry), the round is cancelled without paying.
    - Every timestamp, the closing time included, stays inside the exact-integer range (`0..=MAX_EXACT`).
    - One round at a time. Settling is idempotent, and all its writes are one transaction.
    - A round opens only while the stream is live and belongs to that live observation. If the stream drops, or reconnects into a new observation, before the round settles, it is cancelled (`offline`) and nobody is paid. A round found open at app start is cancelled the same way. Votes count only from messages sent inside the observation.
  - **Quiz:** shields by sub tier (1/2/3) with explicit acknowledgement, off by default. The correct letter alternates, ported from v1. Play advances automatically after reveal. [SQP-041, owner decision on 2026-12-21](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7929345832) supersedes the [earlier podium and fee rules](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918935797).
    - New sessions use free entry or a QC fee. One survivor receives the entire configured QC or ticket prize. A QC prize must exceed the fee.
    - Rank survivors by descending points, then shortest total correct-answer time, then join order. Check eligibility at settlement and continue down the survivor list if necessary. Never promote an eliminated player.
    - If nobody answered correctly across the game or no survivor is eligible, refund every entry and defer the prize. The operator can reuse its amount and currency for a later game. This creates no automatic credit or debt. Cancellation, restart and stream-drop refunds preserve the original currency, including older ticket charges.
    - [Owner decision, 2026-12-22](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940508920): every minigame is joined with `!unirse`, and answers always carry `!` (`!A`…`!D`, any case); a bare letter is plain chat and is ignored.
  - **Race:** 5 tracks × 4 sizes; 3 `!turbo` of 1.5 s per racer. The podium prize is chosen by the streamer:
    - QC, split 55/30/15;
    - Tickets, with the same split preserving the total;
    - or "La Caja", a streamer-defined gift recorded as a prize claim for first place.
      The Race podium is one of the two exceptions to "every winner gets the full prize"; the monthly giveaway is the other.
  - **Mining (Minería Loca)** (owner decisions, 2026-12-15, [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7731898707)):
    - **Board:** 6 asteroids per round (1 nugget, 2 Quantanium traps, 3 empty), placed with the OS CSPRNG. Picks with `!1`…`!6`. At most 3 rounds.
    - **Config:** the streamer sets per game:
      - the entry fee in QC;
      - the prize `{kind: QC | Tickets, amount}`;
      - the consolation `{kind: QC | Tickets, amount}`;
      - `penaltyQc`.
        When the prize is in QC, the entry fee must be lower than the prize.
    - **Nugget:** only finding the nugget wins. If at least one player finds it in a round, the game ends there. Every finder gets the **full prize**, and nobody else gets anything, with no consolation.
    - **Quantanium:** a Quantanium pick eliminates the player and charges `min(penaltyQc, available QC)`. The balance goes to 0 at most and never below. The player is eliminated either way.
    - **Empty:** an empty asteroid keeps the player in the game for the next round.
    - **No nugget:** if nobody finds it after 3 rounds, the game ends, and every surviving player gets the consolation.
    - **Everyone eliminated:** if all players are eliminated, the game ends with no prize.
    - **Owner decisions, 2026-12-22** ([#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950366407)):
      - A player who sends no `!1`…`!6` before the round ends is eliminated, without a penalty.
      - The first pick of a round counts; later ones are ignored.
      - The nugget and the 2 Quantanium are placed again, with the OS CSPRNG, at the start of every round.
      - The Quantanium penalty is destroyed: it is debited and nobody receives it.
      - The streamer sets the lobby (15 s–10 min, 60 s by default) and the round time (15–180 s, 45 s by default). The reveal pause between rounds is a fixed 8 s.
      - A winner who is no longer eligible at settlement (quarantined, or no longer following) is not paid and is audited; every other winner gets the full prize.
      - A Quantanium penalty already revealed is kept if the game is later cancelled or the stream drops; only entry fees are refunded (owner decision, 2026-12-22, on Muse's question).
  - **DataHack** (owner decisions of 2026-12-15 and [2026-12-22](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950338229))
    - Followers enter with `!unirse` and pay a positive QC fee. The streamer sets the full prize in QC or tickets. A QC prize must exceed the QC fee.
    - The streamer enters a private word or supplies a local bank for random selection. [Owner clarification](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7954520299).
    - Each participant has two lives. Only a failed `!hack` costs a life. The first player to solve the word with `!hack <word>` wins the full prize. If time runs out or everyone runs out of lives without a correct guess, the game ends with no winner, no prize and no refund of entry fees.
    - A round lasts five minutes. Players share three `!letra X` hints. Each reveals all occurrences of the letter. A missing letter consumes the hint and costs no life. The first unlocks after 90 seconds and subsequent uses require a 90-second wait.
    - The cancellation and stream-loss refund rule above applies independently of an ordinary finish without a winner.

## 10. Giveaways (`suit-giveaway`, ChatGPT) — draft table shapes for 0026+

Proposed by Claude for ChatGPT to refine. **No giveaway SQL goes into 0026**: these tables get their own later migration once both agents agree in #81 on the final constraints. Agreed so far (ChatGPT review, 2026-12-14):

- Each draw has exactly one immutable terminal outcome. Cancellation with its refunds, and the result, are mutually exclusive and atomic.
- Every ticket debit and every refund has its own unique ledger link.
- Guests never move a wallet.
- Weights are positive and bounded.
- The draw uses a canonical ordered snapshot, with a zero-based roll below `total_weight`.

- `suit_giveaways`: id, name, state (`scheduled|open|closed|drawn|cancelled|no_winner`), is_public, opens_at, closes_at, draw_at, prize_label, prize_image_ref, sponsor_logo_ref, created_at, updated_at, cancel_reason.
- **Public giveaways** (owner decision, 2026-12-14): anyone can join for free, with no Tickets or QC spent. This covers followers and non-followers alike. Every entry has weight 1, and no wallet moves. Only private (followers-only) giveaways take Tickets.
- `suit_giveaway_entries` (append-only): event_id UNIQUE, giveaway_id, user_id, weight, kind (`tickets|free`), created_at. Free entries are limited to one per viewer per giveaway.
  - A ticket entry also writes a `ticket_wallet_transactions` debit (source `suit_giveaway_entry`) in the same transaction.
  - A cancellation writes one compensating credit per previously debited ticket entry (source `suit_giveaway_refund`, exactly once). Free public entries move nothing, on entry or on cancellation.
  - "No winner" leaves the debits in place, so the tickets are burned.
  - **Monthly-giveaway eligibility (owner decision, 2026-12-16):** an entrant who becomes ineligible (quarantined, blacklisted, or unfollows) before the draw is excluded from the eligible snapshot and recorded in the audit log; their spent Tickets are **forfeited and not refunded**. This is distinct from cancellation, which refunds as above. Recorded in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763189398).
- **Entering and drawing (owner decisions, 2026-12-22, SQP-049):**
  - `!registrar N` enters N Tickets into a monthly giveaway (a bare `!registrar` enters 1). A viewer may add more later, but nothing is taken back: there is no `!retirar`.
  - `!registrar` works only while the stream is live, like `!canjear`. A stream drop does not cancel the giveaway.
  - Entries close by themselves at the closing time, or earlier when the streamer closes them. The streamer then presses "Lanzar sorteo"; there is no automatic draw.
  - Public giveaways also use `!registrar`: one free entry, weight 1. `!unirse` stays for minigames.
  - One giveaway (monthly or public) is open or closed at a time.
  - Implemented in migration `0027_suit_giveaways` and `suit_giveaway::store`. Ledger ids: the entry debit is `giveaway:chat:<message id>` (source `suit_giveaway_entry`), and its refund is `refund:<that id>` (source `suit_giveaway_refund`).
- `suit_giveaway_results` (append-only): giveaway_id UNIQUE, winner_user_id, total_weight, roll, entries_sha256, rng `os`, algorithm `weighted-v1` (integer rejection sampling), created_at. Also written to `audit_logs`.
- Legacy season tables and triggers are untouched and only read for history. `wallet_no_legacy_credit` never fires, because SUIT writes no `ticket_transactions`.

## 11. Packaging boundary

- **Claude** keeps a minimal `apps/suit-desktop/src-tauri/tauri.conf.json`, with bundle target `nsis` and `productName` "SUIT - QUANTUM PLAY!", so a local `pnpm --filter @quantum-race/suit-desktop tauri build` works. Claude also adds a Rust CI job (`.github/workflows/rust.yml`): fmt, clippy and tests of the workspace on Linux.
- **ChatGPT** owns the Windows release workflow, installer branding and images, NSIS options, versioning and checksums.
- **Proposed identifier:** `com.ozzyto.suitquantumplay`. It is separate from the v1 `com.ozzyto.quantumrace`, so both apps can be installed side by side (§3 data folder).

## 12. Open questions

1. ~~Public giveaways.~~ Decided by the owner (§10): entry is free and every entry has weight 1, for everyone.
2. ~~Ships.~~ Decided by the owner: the 10 models are the 8 from v1 (Halcón, Lanza, Manta, Martillo, Avispa, Cuervo, Tridente, Mulo) plus **Cometa** and **Espectro**.
3. ~~ChatGPT review of §4, §5, §6 and §10~~. Done on 2026-12-14 and folded in above: credits go to the giveaway bucket, and Claude owns the activation port with ChatGPT reviewing.
4. ~~Third agent.~~ The owner accepted Gemini as frontend and visual systems lead (§1).

## Consequences

- All three agents can work in parallel on disjoint paths. Shared surfaces (`suit-core`, the wallet API, `TokenSource`, `Ingress`/`DomainEvent`, the overlay envelope and `suit-protocol`, `Minigame`, `src/ipc/`) change only through a `TAKE` in #81.
- v1 stays intact and installable next to SUIT. Users migrate with an explicit import.
- The decision to drop drand and commit-reveal applies to SUIT only, at the owner's request. v1 records stay governed by ADR-0003, 0005 and 0022.
