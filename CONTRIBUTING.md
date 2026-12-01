# Contributing

Thanks for helping build QUANTUM RACE! Human and AI contributors follow the same rules: **[AGENTS.md](AGENTS.md)**.

## Quick start

```bash
corepack enable
pnpm install
pnpm check        # typecheck + lint + tests must be green before a PR
```

## Workflow

1. Pick or create a task in [COORDINATION.md](COORDINATION.md) and claim it.
2. Branch from `develop`: `feature/<you>/QR-XXX-short-name`.
3. Commit with Conventional Commits and the task id: `fix(tickets): reject zero-count redemption [QR-031]`.
4. Open a PR into `develop` using the template; paste real test output.
5. Critical areas (see AGENTS.md §5) need a cross-review and owner approval.

## Code style

- TypeScript strict, Prettier (`pnpm format`), ESLint (`pnpm lint`).
- No hard-coded UI strings: add keys to **both** `locales/es.json` and `locales/en.json` (a test checks parity).
- Integers for QP/tickets, basis points for multipliers, UTC milliseconds for timestamps.
- New tables/columns: edit `packages/database/src/schema.ts`, then `pnpm db:generate`, and commit the generated SQL + `migrations.generated.ts`.

## Assets

Only original or properly licensed assets. Never add Star Citizen models, textures, sounds or music. Record every third-party asset in `THIRD_PARTY_NOTICES.md` with its license.
