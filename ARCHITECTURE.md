# ARCHITECTURE

## Overview

```text
┌──────────────────────── Electron app (Windows) ─────────────────────────┐
│ Renderer (React, sandboxed, CSP)                                        │
│   window.quantum.invoke(method, payload)                                │
│            │  single IPC channel "qr:invoke"                            │
│ Preload (CJS, contextBridge)                                            │
│            │                                                            │
│ Main process ── allow-list + sender check + Zod ──► services.ts        │
│            │                                                            │
│   ┌─────────────── domain packages (pure TS, no Electron) ────────────┐ │
│   │ quantum-economy   ticket-engine   simulator(demo)   [giveaway-…]  │ │
│   │                 database (Drizzle + better-sqlite3)                 │ │
│   └──────────────────────────────────────────────────────────────────┘ │
│   SQLite: quantum-race.sqlite  |  quantum-race.demo.sqlite (isolated)   │
└─────────────────────────────────────────────────────────────────────────┘
 Planned: local Fastify server (127.0.0.1:8787) for OBS overlays + REST/WebSocket
          integrations (QUIZ!, NOVA AI); Twitch EventSub WebSocket client.
```

## Packages

| Package           | Responsibility                                                                                                          | Depends on                |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `shared`          | Economy config schema (Zod), domain types, errors, timezone helpers, seeded PRNG (cosmetic only), exact-integer helpers | zod                       |
| `database`        | Schema, migrations, connection/env guard, backup, audit chain, settings & versioned reward rules                        | shared                    |
| `quantum-economy` | Viewers, QP ledger, presence/sub/gift rewards, reconciliation                                                           | database, shared          |
| `ticket-engine`   | Seasons & lifecycle, ticket redemption, quiz rewards, standings                                                         | quantum-economy, database |
| `simulator`       | Demo-only data generation                                                                                               | all of the above          |
| `apps/desktop`    | Electron shell, IPC, UI                                                                                                 | all of the above          |

Race packages (QR-016, ADR-0008): `race-engine` (deterministic plan for an already-decided result, pure TS) and `race-renderer` (Three.js player, no React, shared by the desktop and the future OBS overlay). Neither can select or change a winner.

OBS (QR-017, ADR-0009): `overlay-server` runs the single shared playback session (`SessionHub`) and a read-only Fastify server on 127.0.0.1 inside the Electron main process. `apps/overlay` holds the browser-source pages served by it. `ui` holds the shared race HUD and theme. The desktop Race Director and every OBS source follow the same session clock.

Planned packages (created when implemented, not before): `twitch-sdk`, `quiz-connector`, `nova-connector`, `apps/server`. (The independent giveaway verifier was removed by owner decision, ADR-0019.)

## Invariants

1. **The giveaway engine decides; the race only shows.** The race engine will receive the already-persisted official result and a separate cinematic seed. It has no API to select or change a winner.
2. **Append-only money-like data.** QP and ticket transactions and the audit log are insert-only (enforced by triggers). Balances are caches that `reconcileBalances` can verify.
3. **Idempotency everywhere.** Every external event has a unique `event_id`; replays return `duplicate`.
4. **Frozen entries.** Ticket rows can only be inserted/updated while the season is `OPEN`; enforced in code _and_ by triggers.
5. **Two balances.** Giveaway QP (free, flat rate) vs loyalty QP (payment-linked bonuses). Loyalty QP reaches tickets only through an owner switch (ADR-0002).
6. **Isolated demo.** Each DB file is bound to `production` or `demo` on creation; opening it as the other is refused; simulator calls `assertDemo`.
7. **Integers only** for QP, tickets and probability math; percentages are formatted from integers with BigInt.
8. **UTC storage, Europe/Madrid display**, DST-safe month and day boundaries.

## Data model (Phase 1)

`users` (twitch_user_id unique & immutable, login, display_name) · `subscription_status` · `gift_subscription_events` · `presence_intervals` · `reward_rules` (versioned JSON) · `quantum_transactions` + `quantum_balances` · `giveaway_seasons` · `ticket_transactions` + `ticket_balances` · `quiz_sessions` + `quiz_results` · `application_settings` · `audit_logs` (prev_hash → hash) · `database_migrations`.

## Electron security

`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`; strict CSP; `will-navigate` blocked; `window.open` denied (https links go to the system browser); all permission requests denied; IPC accepts only known methods from the app's own frame and validates payloads with Zod.
