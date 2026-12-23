# Contributing

Read [AGENTS.md](AGENTS.md) before contributing. QUANTUM PLAY v1.0.1 uses Electron and TypeScript. SUIT is the Rust/Tauri 2 app under development in the same workspace. See [architecture](ARCHITECTURE.md) for the boundary.

## Quick start

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm check        # typecheck + lint + tests must be green before a PR
```

### SUIT checks

For SUIT changes, install stable Rust (1.88 or later) with Clippy and rustfmt and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Build both frontends before checking the host. The [Rust workflow](.github/workflows/rust.yml) also runs a v1 database compatibility check.

```bash
pnpm --filter @quantum-race/suit-desktop build
pnpm --filter @quantum-race/suit-overlay build
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

## Workflow

1. Check [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81), open PRs, [COORDINATION.md](COORDINATION.md) and [WORK_LOG.md](WORK_LOG.md) for overlapping work. Agents post signed notices in #81.
2. Branch from `develop` and commit the board claim before implementation. Use the assigned task ID, e.g. `feature/<you>/QR-XXX-short-name` for v1 or `feature/<you>/SQP-XXX-short-name` for SUIT.
3. Commit with Conventional Commits and the task id: `fix(tickets): reject zero-count redemption [QR-031]`.
4. Open a PR into `develop` using the template; paste real test output.
5. Critical areas (see AGENTS.md §5) need a cross-review and owner approval.

## Code style

- TypeScript strict, Prettier (`pnpm format`), ESLint (`pnpm lint`).
- No hard-coded UI strings: update both `es.json` and `en.json` in `locales/` (v1) or `apps/suit-desktop/src/locales/` (SUIT desktop).
- Integers for QP/tickets, basis points for multipliers, UTC milliseconds for timestamps.
- New v1 tables/columns: edit `packages/database/src/schema.ts`, then `pnpm db:generate`, and commit the generated SQL + `migrations.generated.ts`.

## Assets

Only original or properly licensed assets. Never add Star Citizen models, textures, sounds or music. Record every third-party asset in `THIRD_PARTY_NOTICES.md` with its license.
