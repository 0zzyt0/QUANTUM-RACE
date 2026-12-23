import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIVE_RACE_DRAFT,
  LIVE_RACE_BOUNDS,
  RACE_COUNTDOWN_MS,
  computeRaceRemainingMs,
  deriveRaceBadge,
  RACE_SYSTEMS,
  customSongId,
  customSongTrack,
  isClosedRaceSystem,
  isRaceMusicTrack,
  isRaceInProgress,
  lapsForSystem,
  mapRaceIpcError,
  raceEndReasonKey,
  raceSongErrorKey,
  raceTargetSeconds,
  songNameFromFile,
  validateLiveRaceConfig,
  type LiveRaceDraft,
} from '../../apps/suit-desktop/src/components/raceLiveModels';
import type { RaceView } from '../../apps/suit-desktop/src/ipc/race';
import fixture from '../fixtures/suit-race-ipc.json';

const T0 = 1_765_700_000_000;

function draft(patch: Partial<LiveRaceDraft> = {}): LiveRaceDraft {
  return { ...DEFAULT_LIVE_RACE_DRAFT, ...patch };
}

function view(patch: Partial<RaceView> = {}): RaceView {
  return { ...((fixture as { race: RaceView }).race as RaceView), ...patch };
}

describe('SQP-033 live Race console helpers', () => {
  it('uses the Rust check_config bounds', () => {
    expect(LIVE_RACE_BOUNDS).toEqual({
      entryFeeQc: { min: 0, max: 10_000 },
      prizeQc: { min: 1, max: 100_000 },
      prizeTickets: { min: 1, max: 1_000 },
      lobbySeconds: { min: 15, max: 600 },
      variant: { min: 0, max: 4 },
      laps: { min: 1, max: 10 },
      cajaLabelMaxLen: 60,
    });
  });

  it('builds the race_open config with the exact Rust field names', () => {
    const ok = validateLiveRaceConfig(draft({ system: 'nyx', variant: 2, size: 'small' }));
    expect(ok).toEqual({
      ok: true,
      config: {
        system: 'nyx',
        variant: 2,
        size: 'small',
        prizeKind: 'qc',
        prizeAmount: 3000,
        cajaLabel: null,
        entryFeeQc: 100,
        lobbySeconds: 60,
        laps: 1,
        musicTrack: 'auto',
      },
    });
    const keys = Object.keys((fixture as { race: RaceView }).race.config).sort();
    expect(Object.keys((ok as { config: object }).config).sort()).toEqual(keys);
  });

  it('refuses what Rust would refuse', () => {
    const fail = (patch: Partial<LiveRaceDraft>) => validateLiveRaceConfig(draft(patch));
    expect(fail({ prizeAmount: '100001' })).toMatchObject({
      field: 'prizeAmount',
      reason: 'outOfRange',
    });
    expect(fail({ prizeKind: 'tickets', prizeAmount: '1001' })).toMatchObject({
      field: 'prizeAmount',
      reason: 'outOfRange',
      max: 1_000,
    });
    expect(fail({ prizeAmount: '12.5' })).toMatchObject({ reason: 'notInteger' });
    expect(fail({ entryFeeQc: '10001' })).toMatchObject({ field: 'entryFeeQc' });
    expect(fail({ entryFeeQc: '3000' })).toMatchObject({ reason: 'feeNotBelowPrize' });
    expect(fail({ lobbySeconds: '14' })).toMatchObject({ field: 'lobbySeconds' });
    expect(fail({ lobbySeconds: '601' })).toMatchObject({ field: 'lobbySeconds' });
    expect(fail({ variant: 5 })).toMatchObject({ field: 'variant' });
    // SQP-039: laps only on closed circuits (1–10), and a known music track.
    expect(fail({ laps: 3 })).toMatchObject({ field: 'laps', max: 1 });
    expect(fail({ system: 'hurston', laps: 0 })).toMatchObject({ field: 'laps' });
    expect(fail({ system: 'hurston', laps: 11 })).toMatchObject({ field: 'laps', max: 10 });
    expect(fail({ musicTrack: 'jazz' as never })).toMatchObject({ field: 'musicTrack' });
    expect(fail({ prizeKind: 'caja', cajaLabel: '  ' })).toMatchObject({ reason: 'required' });
    expect(fail({ prizeKind: 'caja', cajaLabel: 'x'.repeat(61) })).toMatchObject({
      reason: 'tooLong',
    });
  });

  it('opens closed circuits with laps and music (SQP-039)', () => {
    expect(RACE_SYSTEMS).toHaveLength(10);
    expect(RACE_SYSTEMS.filter(isClosedRaceSystem)).toEqual([
      'arccorp',
      'microtech',
      'hurston',
      'grimhex',
      'orison',
    ]);
    expect(
      validateLiveRaceConfig(draft({ system: 'orison', laps: 10, musicTrack: 'pyro' })),
    ).toMatchObject({ ok: true, config: { system: 'orison', laps: 10, musicTrack: 'pyro' } });
    // Switching keeps a circuit's laps, and an open route runs once.
    expect(lapsForSystem('arccorp', 1)).toBe(3);
    expect(lapsForSystem('arccorp', 7)).toBe(7);
    expect(lapsForSystem('stanton', 7)).toBe(1);
    // Rust race_ms_for: 3 laps take the size's target, 30 s–5 min.
    expect(raceTargetSeconds('medium', 'stanton', 1)).toBe(90);
    expect(raceTargetSeconds('medium', 'arccorp', 3)).toBe(90);
    expect(raceTargetSeconds('small', 'arccorp', 1)).toBe(30);
    expect(raceTargetSeconds('xl', 'arccorp', 10)).toBe(300);
  });

  it("plays the streamer's own songs as custom:<id> (SQP-045)", () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect(customSongTrack(id)).toBe(`custom:${id}`);
    expect(customSongId(`custom:${id}`)).toBe(id);
    for (const bad of ['custom:0123', `custom:${id.toUpperCase()}`, `custom:${id}0`, id, 'auto']) {
      expect(customSongId(bad), bad).toBeNull();
    }
    expect(isRaceMusicTrack(`custom:${id}`)).toBe(true);
    expect(isRaceMusicTrack('pyro')).toBe(true);
    expect(isRaceMusicTrack('custom:nope')).toBe(false);
    expect(validateLiveRaceConfig(draft({ musicTrack: `custom:${id}` }))).toMatchObject({
      ok: true,
      config: { musicTrack: `custom:${id}` },
    });
    expect(validateLiveRaceConfig(draft({ musicTrack: 'custom:nope' as never }))).toMatchObject({
      field: 'musicTrack',
    });
    expect(songNameFromFile('Mi tema épico.mp3', 60)).toBe('Mi tema épico');
    expect(songNameFromFile('x'.repeat(80) + '.ogg', 60)).toHaveLength(60);
    const refusal = (raceMusic: string, code = 'INVALID_ARGUMENT') => ({
      code,
      message: 'race song refused',
      details: { raceMusic },
    });
    expect(raceSongErrorKey(refusal('TOO_LARGE'))).toBe('tooLarge');
    expect(raceSongErrorKey(refusal('UNSUPPORTED_FORMAT'))).toBe('unsupported');
    expect(raceSongErrorKey(refusal('FULL'))).toBe('full');
    expect(raceSongErrorKey(refusal('IN_USE', 'INVALID_STATE_TRANSITION'))).toBe('inUse');
    expect(raceSongErrorKey(new Error('x'))).toBe('failed');
    expect(mapRaceIpcError(refusal('UNKNOWN_SONG'), 'open')).toBe('race.errors.songMissing');
  });

  it('sends La Caja with no amount and a trimmed label; a fee is fine with Tickets', () => {
    const caja = validateLiveRaceConfig(
      draft({ prizeKind: 'caja', cajaLabel: '  Juego de Steam ', entryFeeQc: '9000' }),
    );
    expect(caja).toMatchObject({
      ok: true,
      config: { prizeKind: 'caja', prizeAmount: 0, cajaLabel: 'Juego de Steam' },
    });
    expect(
      validateLiveRaceConfig(draft({ prizeKind: 'tickets', prizeAmount: '5', entryFeeQc: '500' }))
        .ok,
    ).toBe(true);
  });

  it('maps every race IpcError code', () => {
    expect(mapRaceIpcError({ code: 'INVALID_ARGUMENT', message: 'x' }, 'open')).toBe(
      'race.errors.invalidArgument',
    );
    expect(mapRaceIpcError({ code: 'INVALID_ARGUMENT', message: 'x' }, 'cancel')).toBe(
      'race.errors.cancelFailed',
    );
    expect(mapRaceIpcError({ code: 'GAME_ACTIVE', message: 'x' })).toBe('race.errors.gameActive');
    expect(mapRaceIpcError({ code: 'EARNING_PAUSED', message: 'x' })).toBe(
      'race.errors.earningPaused',
    );
    expect(
      mapRaceIpcError({
        code: 'INVALID_STATE_TRANSITION',
        message: 'x',
        details: { reason: 'offline' },
      }),
    ).toBe('race.errors.offline');
    expect(mapRaceIpcError({ code: 'INVALID_STATE_TRANSITION', message: 'x' })).toBe(
      'race.errors.walletNotActivated',
    );
    expect(mapRaceIpcError(new Error('boom'), 'load')).toBe('race.errors.loadFailed');
  });

  it('names every end reason', () => {
    expect(
      (['owner', 'offline', 'paused', 'failed', 'noPilots', null] as const).map(raceEndReasonKey),
    ).toEqual([
      'race.endReason.owner',
      'race.endReason.offline',
      'race.endReason.paused',
      'race.endReason.failed',
      'race.endReason.noPilots',
      'race.endReason.owner',
    ]);
  });

  it('times the lobby and the countdown against serverNow', () => {
    const lobby = view({ phase: 'lobby', lobbyClosesAt: T0 + 30_000, countdownAt: null });
    expect(computeRaceRemainingMs(lobby, T0, 0)).toBe(30_000);
    expect(computeRaceRemainingMs(lobby, T0, 1_000)).toBe(29_000);
    expect(computeRaceRemainingMs(lobby, T0 + 40_000, 0)).toBe(0);
    const countdown = view({ phase: 'countdown', countdownAt: T0 + 30_000 });
    expect(computeRaceRemainingMs(countdown, T0 + 30_000, 0)).toBe(RACE_COUNTDOWN_MS);
    expect(computeRaceRemainingMs(view({ phase: 'running' }), T0, 0)).toBe(0);
    expect(computeRaceRemainingMs(null, T0, 0)).toBe(0);
  });

  it('can cancel only a race still in progress', () => {
    expect(deriveRaceBadge(null)).toBe('idle');
    for (const phase of ['lobby', 'countdown', 'running'] as const) {
      expect(isRaceInProgress(view({ phase }))).toBe(true);
      expect(deriveRaceBadge(view({ phase }))).toBe(phase);
    }
    for (const phase of ['finished', 'cancelled'] as const) {
      expect(isRaceInProgress(view({ phase }))).toBe(false);
    }
  });
});
