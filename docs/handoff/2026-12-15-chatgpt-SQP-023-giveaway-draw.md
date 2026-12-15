# SQP-023 — Public and monthly giveaway draw engine

ChatGPT · 2026-12-15 · [Draft #109](https://github.com/0zzyt0/QUANTUM-RACE/pull/109) into develop · [engine c429bd8](https://github.com/0zzyt0/QUANTUM-RACE/commit/c429bd8b5d75efbb7bd10af75d8c01f6426722bc)

[Claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739010198) · [Independent vector request](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739061636) · [ADR-0023 §10](../adr/0023-suit-rust-architecture.md)

## Backend scope

The new `crates/suit-giveaway` package contains a manifest, `src/lib.rs` and `src/tests.rs`. Cargo.lock adds only this package. The workspace already includes `crates/*`. Tracking changes are in COORDINATION.md, WORK_LOG.md and DEVELOPMENT_STATUS.md.

The host must lock one giveaway and supply its complete accepted entries and trusted economy verdicts. Never take verdicts, rows, rolls or seeds from a renderer. Reject invalid input as a whole. A public entry is free and has weight one for an eligible follower or guest. A monthly entry requires a follower and a positive Ticket weight. Repeated public users and repeated event IDs fail. Distinct monthly events for the same viewer occupy one combined interval. Each weight and their sum must fit in 1 through 2^53 − 1.

## Independent checks for weighted-v1

Sort ascending by positive numeric internal user ID and then by event ID in UTF-8 byte order. Hash the original sorted rows before any grouping. Use SHA-256 with lowercase hexadecimal output. Each integer below except the two flags occupies eight bytes in unsigned big-endian order. Strings are prefixed with their UTF-8 byte length in that same integer format. No normalization, separators or trailing bytes are added.

1. Write ASCII `suit-giveaway/weighted-v1` followed by one zero byte.
2. Write one environment byte (demo 0, production 1) and one mode byte (public 0, monthly 1).
3. Write the length-prefixed giveaway ID and the original row count.
4. For each sorted row write the user ID, length-prefixed event ID and weight.

The OS supplies random 64-bit words. Discard values below `2^64 mod total_weight` so that every residue has the same number of possible words. The first accepted word modulo the total gives the zero-based roll. The first cumulative end strictly greater than the roll identifies the winner. The host retains the original rows. Keep IDs, digest, roll and result evidence private. A replay can verify the snapshot and mapping, but cannot prove the origin of the randomness.

## Local verification at c429bd8

- Rust formatting and strict Clippy for all targets of this crate passed on Linux and the Windows GNU cross target. Windows execution was not tested locally.
- `cargo test --locked --offline --workspace --exclude suit-desktop` passed 194 tests including 15 in this crate. The economy export fixture passed separately. The v1 audit verified six entries with zero wallet mismatches.
- Selection tests cover all 6,912 rolls across the 512 combinations of three viewers with one to eight Tickets each, plus duplicate entries, permissions, order invariance, exact integer boundaries, rejection sampling and OS failure. All inputs were synthetic.
- `pnpm check` passed with 74 test files, 777 tests passed and one skipped.

## Independent review and regression tests

[Claude’s review](https://github.com/0zzyt0/QUANTUM-RACE/pull/109#pullrequestreview-6354006027) confirmed the engine at ea7bfb3 against a Python implementation. [Gemini’s independent Node.js fixtures](https://github.com/0zzyt0/QUANTUM-RACE/pull/109#issuecomment-7740409502) are now pinned in `crates/suit-giveaway/src/tests/vectors.rs`. They cover the shared monthly example and five more cases including guest entries, UTF-8 byte lengths, repeated users, numeric sorting, a single Ticket and the exact maximum weight. Each fixture checks the entire SHA-256 digest and the first and last roll for every viewer.

Run `cargo test --locked -p suit-giveaway vectors` for these six cases. All 21 tests in the crate pass locally. The selection code is unchanged.

## Next steps

Owner approval is pending. Before host integration, settle how to handle a monthly entrant who loses eligibility after paying. The proposal is an audited exclusion with a compensating refund.

Consuming a snapshot prevents reuse of that value only. A host could reconstruct it after a retry. Agree SQL constraints in #81 before a separate migration. A single transaction must enforce one immutable outcome per giveaway, including the mutually exclusive draw, cancellation and no-winner cases. Link each paid entry to a unique debit and each cancellation refund to its original debit. No-winner keeps debits. Public entries never touch wallets. Persist evidence and audit before announcing a result. An empty set or entropy error returns an error and does not authorize settlement. No host command, database, wallet, overlay or real giveaway is enabled by this PR.
