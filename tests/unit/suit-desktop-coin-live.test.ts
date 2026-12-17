import { describe, expect, it } from 'vitest';
import {
  COIN_CONFIG_BOUNDS,
  validateCoinConfig,
} from '../../apps/suit-desktop/src/components/arcadeGiveawayModels';
import {
  coinEndReasonKey,
  computeCoinRemainingMs,
  deriveCoinViewBadge,
  isCoinNoVotes,
  isCoinRoundOpen,
  mapCoinIpcError,
} from '../../apps/suit-desktop/src/components/coinLiveModels';
import type { CoinView } from '../../apps/suit-desktop/src/ipc/coin';

function makeRound(overrides: Partial<CoinView> = {}): CoinView {
  return {
    id: 'coin-round-1',
    state: 'open',
    kind: 'qc',
    amount: 250,
    opensAt: 1_700_000_000_000,
    closesAt: 1_700_000_030_000,
    heads: 7,
    tails: 4,
    winner: null,
    awarded: 0,
    endedAt: null,
    endReason: null,
    ...overrides,
  };
}

describe('SQP-029 live Cara o Cruz desktop helpers & Rust contract alignment', () => {
  it('aligns Coin config bounds strictly to Rust suit-games (1-1000 reward, 10-180 s)', () => {
    expect(COIN_CONFIG_BOUNDS).toEqual({
      rewardQc: { min: 1, max: 1_000 },
      rewardTickets: { min: 1, max: 1_000 },
      roundDurationSec: { min: 10, max: 180 },
    });

    expect(
      validateCoinConfig({ rewardKind: 'qc', rewardAmount: '1000', roundDurationSec: '10' }).ok,
    ).toBe(true);
    expect(
      validateCoinConfig({ rewardKind: 'tickets', rewardAmount: '1', roundDurationSec: '180' }).ok,
    ).toBe(true);
    expect(
      validateCoinConfig({ rewardKind: 'qc', rewardAmount: '1001', roundDurationSec: '30' }),
    ).toMatchObject({ ok: false, field: 'rewardAmount', reason: 'outOfRange', min: 1, max: 1_000 });
    expect(
      validateCoinConfig({ rewardKind: 'qc', rewardAmount: '100', roundDurationSec: '9' }),
    ).toMatchObject({
      ok: false,
      field: 'roundDurationSec',
      reason: 'outOfRange',
      min: 10,
      max: 180,
    });
    expect(
      validateCoinConfig({ rewardKind: 'qc', rewardAmount: '100', roundDurationSec: '181' }),
    ).toMatchObject({
      ok: false,
      field: 'roundDurationSec',
      reason: 'outOfRange',
      min: 10,
      max: 180,
    });
  });

  it('maps every SQP-028 Coin IpcError code including offline vs wallet-not-activated', () => {
    expect(mapCoinIpcError({ code: 'INVALID_ARGUMENT', message: 'bad bounds' }, 'open')).toBe(
      'coin.errors.invalidArgument',
    );
    expect(mapCoinIpcError({ code: 'INVALID_ARGUMENT', message: 'stale id' }, 'cancel')).toBe(
      'coin.errors.cancelFailed',
    );
    expect(mapCoinIpcError({ code: 'GAME_ACTIVE', message: 'busy' }, 'open')).toBe(
      'coin.errors.gameActive',
    );
    expect(mapCoinIpcError({ code: 'EARNING_PAUSED', message: 'paused' }, 'open')).toBe(
      'coin.errors.earningPaused',
    );
    expect(
      mapCoinIpcError(
        { code: 'INVALID_STATE_TRANSITION', message: 'offline', details: { reason: 'offline' } },
        'open',
      ),
    ).toBe('coin.errors.offline');
    expect(
      mapCoinIpcError(
        { code: 'INVALID_STATE_TRANSITION', message: 'wallet not activated' },
        'open',
      ),
    ).toBe('coin.errors.walletNotActivated');
    expect(mapCoinIpcError(new Error('network'), 'load')).toBe('coin.errors.loadFailed');
    expect(mapCoinIpcError(new Error('boom'), 'open')).toBe('coin.errors.unknown');
  });

  it('maps all 4 CoinEndReason values (including offline) and round status badges', () => {
    expect(coinEndReasonKey('owner')).toBe('coin.endReason.owner');
    expect(coinEndReasonKey('paused')).toBe('coin.endReason.paused');
    expect(coinEndReasonKey('payoutFailed')).toBe('coin.endReason.payoutFailed');
    expect(coinEndReasonKey('offline')).toBe('coin.endReason.offline');
    expect(coinEndReasonKey(null)).toBe('coin.endReason.owner');

    expect(deriveCoinViewBadge(null)).toBe('idle');
    expect(deriveCoinViewBadge(makeRound({ state: 'open' }))).toBe('running');
    expect(deriveCoinViewBadge(makeRound({ state: 'settled', winner: 'heads', awarded: 7 }))).toBe(
      'reveal',
    );
    expect(deriveCoinViewBadge(makeRound({ state: 'cancelled', endReason: 'offline' }))).toBe(
      'cancelled',
    );

    expect(isCoinRoundOpen(makeRound({ state: 'open' }))).toBe(true);
    expect(isCoinRoundOpen(makeRound({ state: 'settled' }))).toBe(false);
    expect(isCoinNoVotes(makeRound({ state: 'settled', winner: null, heads: 0, tails: 0 }))).toBe(
      true,
    );
    expect(isCoinNoVotes(makeRound({ state: 'settled', winner: null, heads: 5, tails: 5 }))).toBe(
      false,
    );
  });

  it('computes clock-synced remaining countdown clamped at zero', () => {
    const open = makeRound({ closesAt: 1_700_000_030_000 });
    expect(computeCoinRemainingMs(open, 1_700_000_010_000, 2_500)).toBe(17_500);
    expect(computeCoinRemainingMs(open, 1_700_000_035_000, 0)).toBe(0);
    expect(computeCoinRemainingMs(makeRound({ state: 'settled' }), 1_700_000_010_000, 0)).toBe(0);
    expect(computeCoinRemainingMs(null, 1_700_000_010_000, 0)).toBe(0);
  });
});
