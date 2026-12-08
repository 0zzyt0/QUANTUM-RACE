# QUANTUM RACE — Escape the Solar Storm

> **Watch. Earn. Survive. Win.**

A futuristic Twitch loyalty and cinematic giveaway platform featuring Quantum Points, weighted tickets, automated spaceship races, Star Citizen quiz integration, and OBS broadcasting.

QUANTUM RACE replaces the classic giveaway wheel with an animated spaceship race in which every eligible ticket is a real, mathematically fair chance to win. The official winner is selected by a ticket-weighted cryptographic draw (secret seed committed in advance + public drand beacon) **before** the race is rendered; the race is only a presentation of that result. Records are kept by the operator and the project provides no independent verification tool (ADR-0019, see `docs/giveaway-limitations.md`).

> **Status: `v0.1.0-alpha` — Phase 1 (foundation).** Twitch integration, the fair draw engine and the 3D race are **not implemented yet**. See [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) and [ROADMAP.md](ROADMAP.md).

> QUANTUM RACE is a fan-made community tool. It is **not** an official Cloud Imperium Games or Roberts Space Industries product and ships no Star Citizen assets.

---

## What works today

- Windows/Linux desktop app (Electron + React) with a holographic Command Center, Spanish UI by default and English available.
- SQLite database with migrations, automatic pre-migration backups and integrity checks.
- **Two separate Quantum Point balances:** free _giveaway QP_ (same rate for everybody) and _loyalty QP_ (subscription and gifted-sub bonuses).
- Append-only QP and ticket ledgers, enforced by database triggers; idempotent event handling (no double rewards, no double spending).
- Monthly seasons (Europe/Madrid) with `DRAFT → OPEN → ENTRIES_LOCKED`; once locked, tickets cannot change — not even with raw SQL.
- Ticket redemption (`!reclamar`), quiz podium rewards (6/4/2 tickets), exact integer-based probabilities.
- Hash-chained audit log for every administrative action.
- Isolated **demo mode** (separate database file) with a simulator for 10–1,000 viewers.
- Payment-linked advantages (loyalty QP → extra tickets, quiz subscriber shield) exist as **owner-controlled switches, OFF by default**, with an explicit acknowledgement and an audit entry.

## Requirements

- Node.js **22 LTS** (`>=22.12 <23`) — see `.nvmrc`
- pnpm **10** (`corepack enable`)
- Windows 10/11 x64 for the packaged app (development also works on Linux/macOS)

## Getting started

```bash
corepack enable
pnpm install
pnpm test                 # unit + integration tests
pnpm dev                  # start the desktop app
```

`better-sqlite3` 13 ships N-API prebuilt binaries, so the same build works for Node (tests) and Electron (app) — no native rebuild step.

Start in demo mode with `QR_DEMO_MODE=true pnpm dev`, or switch in **Ajustes → Datos**.

### Useful scripts

| Command                                        | Purpose                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm check`                                   | typecheck + lint + tests                                                  |
| `pnpm test:unit` / `pnpm test:integration`     | test projects                                                             |
| `pnpm db:generate`                             | regenerate SQL migrations after editing `packages/database/src/schema.ts` |
| `pnpm --filter @quantum-race/desktop dist:win` | build the Windows installer (on Windows or CI)                            |

## Repository layout

```text
apps/desktop          Electron main + sandboxed preload + React renderer
packages/shared       config schema, types, timezone helpers, seeded PRNG (cosmetic only)
packages/database     Drizzle schema, migrations, audit chain, settings
packages/quantum-economy  viewers, QP ledger, presence / sub / gift rewards
packages/ticket-engine    seasons, redemption, quiz rewards, standings
packages/simulator    demo-only event simulator
locales/              es.json, en.json (all UI strings)
tests/                unit, integration (statistical & e2e come with later phases)
docs/adr              architecture decision records
docs/handoff          dated hand-off notes between agents
```

## Collaboration

This project is built by the owner together with Claude and ChatGPT. **Every contributor — human or AI — must read [AGENTS.md](AGENTS.md) and [COORDINATION.md](COORDINATION.md) before changing anything.**

## Fairness, privacy and legal notes

- The official draw will use cryptographically secure randomness with a published commitment (Phase 3). `Math.random()` is banned by lint.
- Presence-based rewards measure _estimated eligible presence_, not verified watch time — Twitch does not expose per-viewer watch time.
- Running a real-prize giveaway has legal, tax and platform implications that depend on where you live. Free participation is the default for a reason. This software does not make a giveaway legal.

---

## En español

QUANTUM RACE es una plataforma de fidelización y sorteos para Twitch: los espectadores ganan **Quantum Points** por estar presentes, los canjean por **tickets** con `!reclamar` y cada mes se sortea un premio con una **carrera de naves** cinemática. El ganador se decide antes con un sorteo criptográfico ponderado por tickets (semilla comprometida + baliza pública drand); la carrera solo lo representa. Los registros los guarda el organizador y el proyecto no ofrece una herramienta de verificación independiente (ver `docs/giveaway-limitations.md`).

Estado actual: **Fase 1 (base)**. La interfaz está en español por defecto. Consulta `DEVELOPMENT_STATUS.md` para ver qué funciona y qué falta.

## License

[MIT](LICENSE) © 2026 0zzyt0. Third-party components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
