# ADR-0003: Randomness policy

- Status: Accepted (2026-12-01)

## Decision

- `Math.random()` is banned repository-wide (ESLint `no-restricted-syntax`).
- **Official draws:** only `node:crypto` (CSPRNG) combined with a public drand round according to the forthcoming ADR-0005 (QR-004). Integer arithmetic with rejection sampling; no floats, no modulo bias.
- **Cosmetic / demo randomness:** `createPrng(seed)` (xoshiro128**) from `@quantum-race/shared`. Deterministic so races and demos can be replayed. Never used for anything that decides a prize.
- Simulator seeds and admin event ids use `node:crypto` (`randomInt`, `randomUUID`).
