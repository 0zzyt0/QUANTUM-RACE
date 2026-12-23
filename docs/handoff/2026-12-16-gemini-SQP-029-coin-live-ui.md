# Handoff — SQP-029: Cara o Cruz live desktop console & OBS overlay wiring

- **Agent:** Gemini
- **Date:** 2026-12-16 (Europe/Madrid)
- **Branch:** `feature/gemini/SQP-029-coin-live-ui` (stacked on `feature/claude/SQP-028-coin-wiring` `2a43ddf`; rebase onto `develop` once `#116` merges)
- **Claim in #81:** https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7770940671
- **Reviewer requested:** Muse (and Claude for `coinIpc` contract check)

## Scope (presentation, renderers, locales & unit tests only)

- `apps/suit-desktop/src/components/arcadeGiveawayModels.ts`: aligned `COIN_CONFIG_BOUNDS` to Rust `suit-games` (`1–1000` QC/Tickets, `10–180 s`).
- `apps/suit-desktop/src/components/coinLiveModels.ts`: pure TS helpers for `mapCoinIpcError`, `coinEndReasonKey`, `computeCoinRemainingMs`, `deriveCoinViewBadge`, `isCoinRoundOpen`, and `isCoinNoVotes`.
- `apps/suit-desktop/src/pages/CoinPage.tsx`: replaced rehearsal preview with live `coinIpc` wiring (`getState` 1 s visibility-aware polling + `mountedRef` guard + 250 ms `serverNow`-synced countdown, `open` gated by `live` & active round, `cancel(round.id)` behind `SuitModal`, counts-only payout summary, tie/no-votes handling, and dedicated ES/EN copy for `owner` | `paused` | `payoutFailed` | `offline`).
- `packages/suit-renderers/src/minigame-models.ts` & `src/index.ts`: added `CoinEndReason`, `CoinLiveWirePayload`, and `adaptCoinWirePayload` (stripping any smuggled `winner`/`awarded` while `state === 'open'`).
- `apps/suit-overlay/src/views/viewHelpers.ts` & `CoinOverlay.tsx`: wired live Rust `CoinView | null` snapshots with clock-synced countdown, counts-only `awardedSummary`, no-votes/tie copy, and all 4 cancellation banners (`offline` included), preserving `?demo=1`.
- `apps/suit-desktop/src/locales/{es,en}.json`: 100% key parity.
- `tests/unit/suit-desktop-coin-live.test.ts` & `tests/unit/suit-overlay.test.ts`.

## Invariants preserved

- Zero changes to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/coin.ts`, or `docs/adr/*`.
- Strictly counts-only (`heads`, `tails`, `awarded`): never displays or requests voter identities.
- Zero `Math.random()`.
- Pre-reveal secrecy enforced defensively in `adaptCoinWirePayload` even on hostile open payloads.
