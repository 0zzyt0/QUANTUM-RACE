# QUANTUM PLAY

> Watch. Earn. Survive. Win.

**Version 1.0.1 · Windows x64** · [Release notes](CHANGELOG.md) · [Installation and operator checks](docs/RELEASING.md) · [Giveaway rules and limits](docs/giveaway-limitations.md)

QUANTUM PLAY is a desktop app for Twitch communities. The operator manages viewer rewards, independent games and manual prize draws. Local browser sources show the results in OBS. The default UI language is Spanish. English is also available.

The Windows instructions and operating rules below apply to [v1.0.1](https://github.com/0zzyt0/QUANTUM-RACE/tree/v1.0.1), the stable Electron application. **SUIT** is a separate Rust/Tauri 2 application under development on `develop`. Keep using v1 for live channels. See [project status](DEVELOPMENT_STATUS.md) for what works in SUIT and [contributing](CONTRIBUTING.md) to build it.

## What's included in v1

- Separate DEMO and production SQLite databases, append-only ledgers, a hash-chained local audit log and backup controls.
- Twitch channel and bot authorization, chat commands, stream status, estimated presence, subscription and gift rewards and alerts.
- A permanent ticket wallet with an explicit activation step. Redeeming QP for tickets and reserving tickets for a giveaway are separate actions.
- Weighted giveaways with an advance seed commitment, a frozen roster, two Twitch chat publications and a future drand round. The operator confirms launch. The race presents the saved result. Delivery supports a winner and up to two reserves.
- Heads or Tails, QUIZ!, ship selection, rankings and OBS overlays. Recreational races with wallet payouts remain DEMO-only. Quiz question banks stay private.
- A desktop audio mixer with optional custom tracks, audio archive export and music attenuation during NOVA speech. Capture application audio once in OBS.

QUANTUM PLAY is a fan-made community tool. It is independent of Cloud Imperium Games and Roberts Space Industries and ships no Star Citizen assets.

## Requirements

- Node.js **22 LTS** (`>=22.12 <23`) — see `.nvmrc`
- pnpm **10** (`corepack enable`)
- Windows 10/11 x64 for the packaged app (development also works on Linux/macOS)

## Getting started

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm test                 # unit + integration tests
pnpm dev                  # start the desktop app
```

`better-sqlite3` 13 ships N-API prebuilt binaries, so the same build works for Node (tests) and Electron (app) — no native rebuild step.

For development, use a fresh data directory and verify the DEMO indicator before simulating activity.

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
locales/              es.json, en.json (v1 UI strings)
tests/                unit and integration suites
docs/adr              architecture decision records
docs/handoff          dated hand-off notes between agents
```

## Collaboration

The owner coordinates work in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81). **Every contributor — human or AI — must read [AGENTS.md](AGENTS.md) and [COORDINATION.md](COORDINATION.md) before changing anything.**

## Fairness, privacy and legal notes

- Draw evidence stays on the operator’s PC and in Twitch chat. Chat history is ephemeral. There is no independent timestamp or external certification. `Math.random()` is banned by lint.
- Presence-based rewards measure _estimated eligible presence_, not verified watch time — Twitch does not expose per-viewer watch time.
- Running a real-prize giveaway has legal, tax and platform implications that depend on where you live. With the permanent wallet, subscription QP can also be redeemed. Review applicable rules before offering prizes. This software does not make a giveaway legal.

---

## En español

En **Sorteo Mensual**, comprueba el perfil y las reglas antes de abrir las inscripciones. Con el monedero activo, `!reclamar 2` canjea QP por dos tickets. Para entrar en el sorteo con un ticket disponible, usa `!participar 1`. Para retirarlo antes del cierre, usa `!retirar 1`. El canal puede personalizar estos comandos.

La cancelación antes de guardar el resultado devuelve los tickets reservados. La carrera muestra el resultado ya calculado. Consulta las [reglas para participantes](docs/giveaway-limitations.md#suggested-rules-for-a-wallet-giveaway-spanish) antes de ofrecer premios.

## License

[MIT](LICENSE) © 2026 0zzyt0. Third-party components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
