import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptCoinWirePayload,
  sanitizeCoinPayload,
  sanitizeDataHackPayload,
  sanitizeMiningPayload,
} from '../../packages/suit-renderers/src/minigame-models';
import {
  RACE_DEGRADATION_LADDER,
  RACE_LIVE_PROTO,
  RACE_MUSIC_CATALOG,
  RACE_MUSIC_TRACK_IDS,
  RACE_PILOT_FLAG,
  RaceFrameBuffer,
  getRaceDegradationProfile,
  interpolateRaceFrames,
  isRaceLiveSnapshotCandidate,
  isSafeLoopbackAudioUrl,
  isSupportedRaceProto,
  normalizeRaceMusicTrack,
  resolveEffectiveMusicTrack,
  sanitizeRaceLiveSnapshot,
  sortInterpolatedStandings,
  type RaceLiveEvent,
  type RaceLiveFrame,
  type RaceLiveSnapshot,
} from '../../packages/suit-renderers/src/race-3d-contract';
import { describeRaceEvent } from '../../packages/suit-renderers/src/race-event-feed';
import { sampleRace3DDemoPlayback } from '../../packages/suit-renderers/src/race-3d-demo-fixture';
import { buildCanonicalTrackJson } from '../../packages/suit-renderers/src/race-tracks-data';
import {
  RACE_CLOSED_TRACK_IDS,
  RACE_OPEN_TRACK_IDS,
  RACE_TRACK_IDS,
  clampRaceLaps,
  isClosedRaceTrack,
  sanitizeRacePayload,
} from '../../packages/suit-renderers/src/race-model';
import { FpsWatchdog } from '../../apps/suit-overlay/src/fps-watchdog';
import { readOverlayParams } from '../../apps/suit-overlay/src/params';
import {
  CueDeduplicator,
  SUIT_OVERLAY_VIEWS,
  isSafeMediaUrl,
  parseOverlayEnvelope,
  sanitizeGiveawayPayload,
} from '../../apps/suit-overlay/src/protocol';
import {
  buildCoinPresentation,
  buildDataHackPresentation,
  buildGiveawayPresentation,
  buildMiningPresentation,
  formatRacePodiumPrize,
  formatRaceTrackBadge,
} from '../../apps/suit-overlay/src/views/viewHelpers';

const ROOT = resolve(import.meta.dirname, '..', '..');

describe('SQP-012 suit-overlay URL parameters', () => {
  it('parses all 11 ADR-0023 §8 views and clamps numeric parameters safely', () => {
    for (const view of SUIT_OVERLAY_VIEWS) {
      const p = readOverlayParams({
        pathname: `/overlay/${view}`,
        search:
          '?token=abc123&lang=en&transparent=1&fps=240&scale=0.1&quality=medium&style=quantum-surge',
      });
      expect(p.view).toBe(view);
      expect(p.token).toBe('abc123');
      expect(p.lang).toBe('en');
      expect(p.transparent).toBe(true);
      expect(p.fps).toBe(144);
      expect(p.scale).toBe(0.5);
      expect(p.quality).toBe('medium');
      expect(p.style).toBe('quantum-surge');
    }

    const fallback = readOverlayParams({ pathname: '/overlay/unknown', search: '' });
    expect(fallback.view).toBeNull();
    expect(fallback.lang).toBe('es');
    expect(fallback.fps).toBe(60);
    expect(fallback.quality).toBe('auto');
  });
});

describe('SQP-012 ADR-0023 §8 envelope, cue dedup & secrecy guards', () => {
  it('validates v1 envelopes and rejects malformed messages', () => {
    const ok = parseOverlayEnvelope({
      v: 1,
      type: 'event',
      topic: 'alerts',
      seq: 7,
      at: 1700000000000,
      serverNow: 1700000000050,
      cue: 'alert:sub:123',
      payload: { items: [] },
    });
    expect(ok).not.toBeNull();
    expect(ok?.cue).toBe('alert:sub:123');

    expect(
      parseOverlayEnvelope({ v: 2, type: 'snapshot', topic: 'balance', seq: 0, at: 0 }),
    ).toBeNull();
    expect(
      parseOverlayEnvelope({ v: 1, type: 'other', topic: 'balance', seq: 0, at: 0 }),
    ).toBeNull();
    expect(
      parseOverlayEnvelope({ v: 1, type: 'snapshot', topic: 'balance', seq: -1, at: 0 }),
    ).toBeNull();
    expect(
      parseOverlayEnvelope({ v: 1, type: 'event', topic: 'alerts', seq: 1, at: 1, cue: 99 }),
    ).toBeNull();
  });

  it('seeds reconnect snapshot cues without firing them and deduplicates repeats', () => {
    const dedup = new CueDeduplicator(4);
    dedup.seed(['cue-1', 'cue-2']);
    expect(dedup.accept('cue-1')).toBe(false);
    expect(dedup.accept('cue-2')).toBe(false);
    expect(dedup.accept('cue-3')).toBe(true);
    expect(dedup.accept('cue-3')).toBe(false);
    expect(dedup.accept(null)).toBe(false);
  });

  it('strips giveaway winnerDisplayName for every non-drawn state (secrecy invariant)', () => {
    const states = ['scheduled', 'open', 'closed', 'cancelled', 'no_winner'] as const;
    for (const state of states) {
      const sanitized = sanitizeGiveawayPayload({
        name: 'Monthly',
        state,
        isPublic: false,
        prizeLabel: 'Ship',
        participantCount: 10,
        totalWeight: 20,
        winnerDisplayName: 'LeakyWinner',
      });
      expect(sanitized.winnerDisplayName).toBeNull();
    }

    const drawn = sanitizeGiveawayPayload({
      name: 'Monthly',
      state: 'drawn',
      isPublic: false,
      prizeLabel: 'Ship',
      participantCount: 10,
      totalWeight: 20,
      winnerDisplayName: 'OfficialWinner',
    });
    expect(drawn.winnerDisplayName).toBe('OfficialWinner');
  });

  it('accepts only loopback /media/<hash>.<ext> URLs for banner & giveaway images', () => {
    expect(isSafeMediaUrl('/media/0123456789abcdef0123456789abcdef.png')).toBe(true);
    expect(isSafeMediaUrl('/media/abcdef0123456789.webp')).toBe(true);
    expect(isSafeMediaUrl('https://evil.example/img.png')).toBe(false);
    expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeMediaUrl('/media/../secret.png')).toBe(false);
    expect(isSafeMediaUrl('/media/file.svg')).toBe(false);
  });
});

describe('SQP-012 FPS watchdog (ADR-0009 non-oscillating fallback)', () => {
  it('steps down high -> medium -> low after two consecutive degraded windows and never oscillates up', () => {
    const wd = new FpsWatchdog({ targetFps: 60, initialQuality: 'high', windowMs: 2000 });
    expect(wd.quality).toBe('high');

    // Feed 30 FPS (33.33 ms/frame) for 1st 2s window -> streak=1, stays high
    for (let i = 0; i < 60; i++) {
      expect(wd.sample(34)).toBeNull();
    }
    expect(wd.quality).toBe('high');

    // Feed 30 FPS for 2nd consecutive 2s window -> steps down to medium
    let stepped: string | null = null;
    for (let i = 0; i < 60; i++) {
      const r = wd.sample(34);
      if (r) stepped = r;
    }
    expect(stepped).toBe('medium');
    expect(wd.quality).toBe('medium');

    // Recovery to 60 FPS keeps medium (no upward oscillation)
    for (let i = 0; i < 125; i++) {
      expect(wd.sample(16.6)).toBeNull();
    }
    expect(wd.quality).toBe('medium');

    // Two more degraded windows step down to low
    for (let w = 0; w < 2; w++) {
      for (let i = 0; i < 60; i++) {
        wd.sample(34);
      }
    }
    expect(wd.quality).toBe('low');
  });
});

describe('SQP-012 PixiJS CSP safety & v1 isolation', () => {
  it('imports pixi.js/unsafe-eval for strict CSP and stays decoupled from v1 overlay/ui', () => {
    const cspSafe = readFileSync(resolve(ROOT, 'apps/suit-overlay/src/pixi/csp-safe.ts'), 'utf8');
    expect(cspSafe).toContain("import 'pixi.js/unsafe-eval'");

    const pkg = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-overlay/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };

    expect(pkg.dependencies?.['pixi.js']).toBeDefined();
    expect(pkg.dependencies?.['@quantum-race/suit-renderers']).toBe('workspace:*');
    expect(pkg.dependencies?.['@quantum-race/ui']).toBeUndefined();
    expect(pkg.dependencies?.['@quantum-race/race-renderer']).toBeUndefined();
  });
});

describe('SQP-026 OBS overlays ADR-0023 §9–§10 parity & 5 Quantum Race tracks', () => {
  it('formats Coin presentation for tie (pays nobody) and full reward per winner without pot split', () => {
    const tie = buildCoinPresentation(
      sanitizeCoinPayload({
        phase: 'reveal',
        ueeCount: 6,
        vanduulCount: 6,
        rewardKind: 'tickets',
        rewardAmount: 2,
        outcome: 'tie',
        winners: [{ displayName: 'MustNotRender', payoutQc: 500 }],
      }),
      'es',
    );
    expect(tie.isTie).toBe(true);
    expect(tie.medallionLabel).toBe('EMPATE · NADIE COBRA');
    expect(tie.rewardBadge).toBe('2 Tickets / ganador');
    expect(tie.split).toEqual({ ueePct: 50, vanduulPct: 50 });
    expect(tie.winners).toEqual([]);

    const win = buildCoinPresentation(
      sanitizeCoinPayload({
        phase: 'reveal',
        ueeCount: 8,
        vanduulCount: 4,
        rewardKind: 'tickets',
        rewardAmount: 2,
        outcome: 'uee',
        winners: [
          { displayName: 'Cometa_Ace', payoutQc: 0, payoutAmount: 2, payoutKind: 'tickets' },
        ],
      }),
      'en',
    );
    expect(win.isTie).toBe(false);
    expect(win.medallionLabel).toBe('UEE · HEADS');
    expect(win.split).toEqual({ ueePct: 67, vanduulPct: 33 });
    expect(win.winners).toEqual([{ displayName: 'Cometa_Ace', payoutText: '2 Tickets' }]);
  });

  it('formats Mining presentation with !1…!6 commands, Quantanium penalty, and Tickets/consolation winners', () => {
    const running = buildMiningPresentation(
      sanitizeMiningPayload({
        phase: 'running',
        round: 1,
        totalRounds: 3,
        participantCount: 14,
        prizeKind: 'tickets',
        prizeLabel: '2 Tickets',
        consolationLabel: '200 QC',
        penaltyQc: 150,
        asteroids: [{ slot: 1, minersCount: 4, instabilityPct: 50, content: 'gold' }],
        roundWinners: [
          { displayName: 'LeakyMiner', rewardQc: 0, rewardAmount: 2, rewardKind: 'tickets' },
        ],
      }),
      'es',
    );
    expect(running.commandHint).toContain('!1 … !6');
    expect(running.commandHint).not.toContain('!picar');
    expect(running.penaltyBadge).toBe('-150 QC');
    expect(running.consolationText).toBe('Consolación: 200 QC');
    expect(running.winners).toEqual([]);

    const reveal = buildMiningPresentation(
      sanitizeMiningPayload({
        phase: 'reveal',
        round: 3,
        totalRounds: 3,
        participantCount: 14,
        prizeKind: 'tickets',
        asteroids: [],
        roundWinners: [
          { displayName: 'Ace', rewardQc: 0, rewardAmount: 2, rewardKind: 'tickets' },
          {
            displayName: 'Survivor',
            rewardQc: 200,
            rewardAmount: 200,
            rewardKind: 'qc',
            isConsolation: true,
          },
        ],
      }),
      'es',
    );
    expect(reveal.winners[0]).toMatchObject({
      displayName: 'Ace',
      rewardText: '2 Tickets',
      isConsolation: false,
    });
    expect(reveal.winners[1]).toMatchObject({
      displayName: 'Survivor',
      rewardText: '200 QC',
      isConsolation: true,
      suffix: ' · CONSOLACIÓN',
    });
  });

  it('formats DataHack presentation with entry cost, followers-only badge, and 90 s !letra timers', () => {
    const locked = buildDataHackPresentation(
      sanitizeDataHackPayload({
        phase: 'running',
        participantCount: 11,
        entryCostQc: 50,
        followerOnly: true,
        maskedPattern: '_ U _ _ T U M',
        wildcardsUsed: 0,
        wildcardLockRemainingMs: 90_000,
      }),
      'es',
    );
    expect(locked.entryCostBadge).toBe('Entrada: 50 QC');
    expect(locked.followerBadge).toBe('SOLO SEGUIDORES');
    expect(locked.wildcardStatus).toEqual({ tone: 'warn', label: 'BLOQUEO 01:30' });

    const ready = buildDataHackPresentation(
      sanitizeDataHackPayload({
        phase: 'running',
        participantCount: 11,
        entryCostQc: 50,
        maskedPattern: '_ U _ _ T U M',
        wildcardsUsed: 1,
      }),
      'en',
    );
    expect(ready.wildcardStatus).toEqual({ tone: 'ready', label: 'READY' });

    const cooldown = buildDataHackPresentation(
      sanitizeDataHackPayload({
        phase: 'running',
        participantCount: 11,
        maskedPattern: '_ U _ _ T U M',
        wildcardsUsed: 1,
        wildcardCooldownRemainingMs: 45_000,
      }),
      'es',
    );
    expect(cooldown.wildcardStatus).toEqual({ tone: 'warn', label: 'ESPERA 00:45' });

    const exhausted = buildDataHackPresentation(
      sanitizeDataHackPayload({
        phase: 'running',
        participantCount: 11,
        maskedPattern: 'Q U _ _ T U M',
        wildcardsUsed: 3,
        wildcardsTotal: 3,
      }),
      'es',
    );
    expect(exhausted.wildcardStatus).toBeNull();

    // Non-running phases must never show !letra READY/LISTO availability
    const nonRunningPhases = ['idle', 'lobby', 'safety_delay', 'reveal', 'finished'] as const;
    for (const phase of nonRunningPhases) {
      const inactive = buildDataHackPresentation(
        sanitizeDataHackPayload({
          phase,
          participantCount: 11,
          maskedPattern: '_ U _ _ T U M',
          wildcardsUsed: 0,
          wildcardsTotal: 3,
        }),
        'es',
      );
      expect(inactive.wildcardStatus).toBeNull();
    }
  });

  it('formats Race track theme badges and restricts La Caja strictly to 1st place', () => {
    const singleKindCaja = sanitizeRacePayload({
      phase: 'finished',
      trackId: 'pyro',
      trackSize: 'xl',
      trackLength: 1600,
      elapsedMs: 24_000,
      prizeKind: 'caja',
      pilots: [],
      podium: [
        { rank: 1, pilotId: 'p1', displayName: 'Valkiria_01', shipId: 'cometa' },
        { rank: 2, pilotId: 'p2', displayName: 'Orion_K', shipId: 'espectro' },
        { rank: 3, pilotId: 'p3', displayName: 'Draco_Zero', shipId: 'halcon' },
      ],
    });
    expect(formatRaceTrackBadge(singleKindCaja, 'es')).toBe('PYR-02 · Nebulosa de Pyro · XL');
    expect(
      singleKindCaja.podium.map((entry) =>
        formatRacePodiumPrize(entry, singleKindCaja.prizeKind, 'es'),
      ),
    ).toEqual(['LA CAJA', null, null]);
    expect(
      singleKindCaja.podium.map((entry) =>
        formatRacePodiumPrize(entry, singleKindCaja.prizeKind, 'en'),
      ),
    ).toEqual(['THE BOX', null, null]);

    // Direct formatter defense even if an unsanitized rank-2 entry passes prizeKind: 'caja'
    expect(
      formatRacePodiumPrize(
        { rank: 2, pilotId: 'p2', displayName: 'Orion_K', shipId: 'specter', prizeKind: 'caja' },
        'caja',
        'es',
      ),
    ).toBeNull();

    const mixedFinished = sanitizeRacePayload({
      phase: 'finished',
      trackId: 'stanton',
      trackSize: 'medium',
      trackLength: 1000,
      elapsedMs: 24_000,
      prizeKind: 'qc',
      pilots: [],
      podium: [
        {
          rank: 1,
          pilotId: 'p1',
          displayName: 'Valkiria_01',
          shipId: 'cometa',
          prizeKind: 'tickets',
          prizeAmount: 2,
        },
        {
          rank: 2,
          pilotId: 'p2',
          displayName: 'Orion_K',
          shipId: 'espectro',
          prizeKind: 'qc',
          prizeQc: 750,
        },
      ],
    });
    expect(formatRacePodiumPrize(mixedFinished.podium[0]!, mixedFinished.prizeKind, 'es')).toBe(
      '+2 Tickets',
    );
    expect(formatRacePodiumPrize(mixedFinished.podium[1]!, mixedFinished.prizeKind, 'es')).toBe(
      '+750 QC',
    );
  });

  it('formats Giveaway presentation for public free non-refunded cancel, allowlisted sponsor logo, and secrecy', () => {
    const publicCancel = buildGiveawayPresentation(
      {
        name: 'Sorteo Comunitario',
        state: 'cancelled',
        isPublic: true,
        prizeLabel: 'Nave Starter',
        sponsorLogoUrl: '/media/0123456789abcdef0123456789abcdef.png',
        participantCount: 30,
        totalWeight: 30,
        winnerDisplayName: 'MustNotLeak',
      },
      'es',
    );
    expect(publicCancel.eyebrow).toBe('SORTEO PÚBLICO · GRATIS (PESO 1)');
    expect(publicCancel.stateLabel).toBe('CANCELADO');
    expect(publicCancel.freeWeightBadge).toBe('Peso 1 · 0 Tickets');
    expect(publicCancel.safeSponsorLogoUrl).toBe('/media/0123456789abcdef0123456789abcdef.png');
    expect(publicCancel.safe.winnerDisplayName).toBeNull();

    const unsafeMonthly = buildGiveawayPresentation(
      {
        name: 'Monthly Draw',
        state: 'cancelled',
        isPublic: false,
        prizeLabel: 'Ship',
        sponsorLogoUrl: 'https://evil.example/logo.png',
        participantCount: 12,
        totalWeight: 40,
        winnerDisplayName: 'LeakyWinner',
      },
      'en',
    );
    expect(unsafeMonthly.eyebrow).toBe('MONTHLY GIVEAWAY · SUIT');
    expect(unsafeMonthly.stateLabel).toBe('CANCELLED · REFUNDED');
    expect(unsafeMonthly.freeWeightBadge).toBeNull();
    expect(unsafeMonthly.safeSponsorLogoUrl).toBeNull();
    expect(unsafeMonthly.safe.winnerDisplayName).toBeNull();
  });

  it('adapts live Rust CoinView | null wire payloads (SQP-028/029) with pre-reveal secrecy and offline cancel copy', () => {
    const empty = adaptCoinWirePayload(null, 1_700_000_000_000);
    expect(empty.phase).toBe('idle');
    expect(empty.winningSide).toBeNull();

    // Open round with hostile smuggled winner/awarded must strip them completely.
    const openHostile = adaptCoinWirePayload(
      {
        id: 'coin-42',
        state: 'open',
        kind: 'qc',
        amount: 350,
        opensAt: 1_700_000_000_000,
        closesAt: 1_700_000_020_000,
        heads: 11,
        tails: 8,
        winner: 'heads',
        awarded: 11,
        endedAt: null,
        endReason: null,
      },
      1_700_000_005_000,
    );
    expect(openHostile.phase).toBe('lobby');
    expect(openHostile.remainingMs).toBe(15_000);
    expect(openHostile.winningSide).toBeNull();
    expect(openHostile.outcome).toBeNull();
    expect(openHostile.awardedCount).toBe(0);

    // Final 3 seconds switch visual spin phase to running without revealing outcome.
    const openFinal = adaptCoinWirePayload(
      {
        id: 'coin-42',
        state: 'open',
        kind: 'qc',
        amount: 350,
        opensAt: 1_700_000_000_000,
        closesAt: 1_700_000_020_000,
        heads: 11,
        tails: 8,
        winner: null,
        awarded: 0,
        endedAt: null,
        endReason: null,
      },
      1_700_000_018_000,
    );
    expect(openFinal.phase).toBe('running');
    expect(openFinal.remainingMs).toBe(2_000);
    expect(openFinal.winningSide).toBeNull();

    // Settled heads round: counts-only awardedSummary (no voter identities).
    const settledHeads = adaptCoinWirePayload(
      {
        id: 'coin-42',
        state: 'settled',
        kind: 'tickets',
        amount: 2,
        opensAt: 1_700_000_000_000,
        closesAt: 1_700_000_020_000,
        heads: 12,
        tails: 6,
        winner: 'heads',
        awarded: 12,
        endedAt: 1_700_000_020_100,
        endReason: null,
      },
      1_700_000_025_000,
    );
    const settledEs = buildCoinPresentation(settledHeads, 'es');
    expect(settledEs.isTie).toBe(false);
    expect(settledEs.isCancelled).toBe(false);
    expect(settledEs.medallionLabel).toBe('UEE · CARA');
    expect(settledEs.awardedSummary).toBe('12 ganadores · +2 Tickets c/u');
    expect(settledEs.winners).toEqual([]);

    // Settled no-votes round: dedicated no-votes copy, 0 payouts.
    const noVotes = adaptCoinWirePayload(
      {
        id: 'coin-43',
        state: 'settled',
        kind: 'qc',
        amount: 200,
        opensAt: 1_700_000_000_000,
        closesAt: 1_700_000_020_000,
        heads: 0,
        tails: 0,
        winner: null,
        awarded: 0,
        endedAt: 1_700_000_020_100,
        endReason: null,
      },
      1_700_000_025_000,
    );
    expect(buildCoinPresentation(noVotes, 'es').medallionLabel).toBe('SIN VOTOS · NADIE COBRA');
    expect(buildCoinPresentation(noVotes, 'en').medallionLabel).toBe('NO VOTES · NO PAYOUT');

    // Cancelled due to stream drop (`offline`): dedicated ES & EN copy.
    const cancelledOffline = adaptCoinWirePayload(
      {
        id: 'coin-44',
        state: 'cancelled',
        kind: 'qc',
        amount: 250,
        opensAt: 1_700_000_000_000,
        closesAt: 1_700_000_020_000,
        heads: 4,
        tails: 2,
        winner: null,
        awarded: 0,
        endedAt: 1_700_000_010_000,
        endReason: 'offline',
      },
      1_700_000_012_000,
    );
    const cancelEs = buildCoinPresentation(cancelledOffline, 'es');
    const cancelEn = buildCoinPresentation(cancelledOffline, 'en');
    expect(cancelEs.isCancelled).toBe(true);
    expect(cancelEs.medallionLabel).toBe('RONDA CANCELADA');
    expect(cancelEs.cancelledBanner).toBe('Cancelada: la emisión se cortó · 0 pagos');
    expect(cancelEn.cancelledBanner).toBe('Cancelled: stream went offline · 0 payouts');
    expect(cancelEs.awardedSummary).toBeNull();
  });
});

describe('SQP-030 Cara o Cruz 3D PBR minted gold coin OBS overlay', () => {
  it('defaults overlay mode to 3d and supports ?mode=2d lightweight fallback', () => {
    const def = readOverlayParams({ pathname: '/overlay/coin', search: '?token=t1' });
    expect(def.mode).toBe('3d');
    const fallback = readOverlayParams({
      pathname: '/overlay/coin',
      search: '?token=t1&mode=2d',
    });
    expect(fallback.mode).toBe('2d');
  });

  it('keeps Three.js 3D coin lazy-loaded, transparent for OBS, deterministic, and CDN-free', () => {
    const sceneSrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/three/Coin3DScene.tsx'),
      'utf8',
    );
    const audioSrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/audio/coinAudio.ts'),
      'utf8',
    );
    const overlaySrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/CoinOverlay.tsx'),
      'utf8',
    );

    expect(sceneSrc).not.toMatch(/Math\.random/);
    expect(audioSrc).not.toMatch(/Math\.random/);
    expect(sceneSrc).not.toMatch(/https?:\/\//);
    expect(audioSrc).not.toMatch(/https?:\/\//);
    expect(sceneSrc).toContain('alpha: true');
    expect(sceneSrc).toContain('scene.background = null');
    expect(overlaySrc).toContain("import('../three/Coin3DScene')");
    expect(overlaySrc).toContain("params.mode === '2d'");
    const stage3d = overlaySrc.slice(overlaySrc.indexOf('ov-coin3d-stage'));
    expect(stage3d.indexOf('is-vanduul')).toBeGreaterThan(-1);
    expect(stage3d.indexOf('is-vanduul')).toBeLessThan(stage3d.indexOf('ov-coin3d-slot'));
    expect(stage3d.indexOf('ov-coin3d-slot')).toBeLessThan(stage3d.indexOf('is-uee'));
  });
});

describe('SQP-031 Quantum Race 3D PBR OBS overlay (ADR-0024 / proto: 1)', () => {
  it('rejects unknown proto versions and enforces podium secrecy prior to finished', () => {
    const unknown = { proto: 99, raceId: 'future-1', phase: 'running' };
    expect(isRaceLiveSnapshotCandidate(unknown)).toBe(true);
    expect(isSupportedRaceProto(unknown)).toBe(false);
    expect(sanitizeRaceLiveSnapshot(unknown)).toBeNull();

    const runningWithLeakyPodium: RaceLiveSnapshot = {
      proto: RACE_LIVE_PROTO,
      raceId: 'r-101',
      phase: 'running',
      track: {
        system: 'stanton',
        variant: 2,
        size: 'large',
        lengthMm: 2_200_000,
        geometryRev: 'rev-test',
      },
      grid: [
        { pilotId: 'p1', displayName: 'Valkiria', shipId: 'falcon', slot: 0, shielded: true },
        { pilotId: 'p2', displayName: 'Orion', shipId: 'phoenix', slot: 1, shielded: false },
      ],
      tick: 50,
      simMs: 5000,
      lastFrame: null,
      cosmeticSeed: 42,
      podium: [{ rank: 1, pilotId: 'p1', displayName: 'Valkiria', shipId: 'falcon', prizeQc: 550 }],
    };

    const sanitizedRunning = sanitizeRaceLiveSnapshot(runningWithLeakyPodium);
    expect(sanitizedRunning).not.toBeNull();
    expect(sanitizedRunning?.podium).toEqual([]);

    const finished = sanitizeRaceLiveSnapshot({
      ...runningWithLeakyPodium,
      phase: 'finished',
      podium: [
        { rank: 1, pilotId: 'p1', displayName: 'Valkiria', shipId: 'falcon', prizeKind: 'caja' },
        { rank: 2, pilotId: 'p2', displayName: 'Orion', shipId: 'phoenix', prizeKind: 'caja' },
      ],
    });
    expect(finished?.podium).toHaveLength(2);
    expect(finished?.podium[0]?.prizeKind).toBe('caja');
    expect(finished?.podium[1]?.prizeKind).toBeUndefined();
  });

  it('interpolates 10 Hz frames strictly within [0, 1] and ranks finish events above progress', () => {
    const grid = [
      { pilotId: 'p0', displayName: 'Alpha', shipId: 'falcon', slot: 0, shielded: true },
      { pilotId: 'p1', displayName: 'Beta', shipId: 'manta', slot: 1, shielded: false },
    ] as const;
    const prev: RaceLiveFrame = {
      tick: 10,
      simMs: 1000,
      p: [
        [0, 1_000_000, -2000, 50_000, RACE_PILOT_FLAG.SHIELD],
        [1, 1_020_000, 2000, 48_000, RACE_PILOT_FLAG.TURBO],
      ],
    };
    const next: RaceLiveFrame = {
      tick: 11,
      simMs: 1100,
      p: [
        [0, 1_050_000, -1000, 50_000, RACE_PILOT_FLAG.SHIELD],
        [1, 1_060_000, 1000, 48_000, RACE_PILOT_FLAG.TURBO | RACE_PILOT_FLAG.IN_NEBULA],
      ],
    };

    // Midpoint interpolation (alpha = 0.5)
    const mid = interpolateRaceFrames(grid, 2_000_000, prev, next, 1050, new Map());
    expect(mid[0]?.progress).toBeCloseTo(1_025_000 / 2_000_000, 6);
    expect(mid[0]?.laneMeters).toBeCloseTo(-1.5, 6);
    expect(mid[1]?.inNebula).toBe(true);

    // Strictly clamped — NEVER extrapolates past nextFrame even if renderSimMs > next.simMs
    const clamped = interpolateRaceFrames(grid, 2_000_000, prev, next, 1600, new Map());
    expect(clamped[0]?.progress).toBeCloseTo(1_050_000 / 2_000_000, 6);

    // Authoritative `finish` rank strictly wins over slightly higher interpolated progress
    const withFinish = interpolateRaceFrames(grid, 2_000_000, prev, next, 1100, new Map([[0, 1]]));
    const ordered = sortInterpolatedStandings(withFinish);
    expect(ordered[0]?.slot).toBe(0);
    expect(ordered[0]?.finishRank).toBe(1);
    expect(ordered[1]?.slot).toBe(1);
  });

  it('buffers 10 Hz frames cleanly for monotonic 60 FPS playback with zero freezes or extrapolation (SQP-083)', () => {
    const buf = new RaceFrameBuffer({ capacity: 8, delayMs: 120 });
    const makeFrame = (tick: number): RaceLiveFrame => ({
      tick,
      simMs: tick * 100,
      p: [[0, tick * 2500, 0, 25_000, 0]],
    });

    // Seed initial ticks (0..3 -> 0..300 ms) so playback starts smoothly behind latest by 120 ms
    buf.push(makeFrame(0), 1000);
    buf.push(makeFrame(1), 1100);
    buf.push(makeFrame(2), 1200);
    buf.push(makeFrame(3), 1300);

    // Simulate 60 FPS (~16.67 ms steps) across 10 Hz frame arrivals (ticks 4..10)
    let nextTick = 4;
    let prevSim = buf.sample(1300).renderSimMs;
    const deltas: number[] = [];
    for (let step = 1; step <= 42; step++) {
      const wallMs = 1300 + step * (1000 / 60);
      while (nextTick * 100 + 1000 <= wallMs) {
        buf.push(makeFrame(nextTick), nextTick * 100 + 1000);
        nextTick += 1;
      }
      const pair = buf.sample(wallMs);
      expect(pair.prevFrame).not.toBeNull();
      expect(pair.nextFrame).not.toBeNull();
      expect(pair.renderSimMs).toBeGreaterThanOrEqual(pair.prevFrame!.simMs);
      expect(pair.renderSimMs).toBeLessThanOrEqual(pair.nextFrame!.simMs);
      const d = pair.renderSimMs - prevSim;
      deltas.push(d);
      prevSim = pair.renderSimMs;
    }

    // Every 60 FPS frame advances smoothly (~16.7 ms) with ZERO 20 ms stalls and ZERO 20% teleports!
    for (const d of deltas) {
      expect(d).toBeGreaterThan(10);
      expect(d).toBeLessThan(26);
    }

    // Strict ADR-0024 §5 clamp: if frames stop arriving, cursor never extrapolates past latest.simMs
    const stalled = buf.sample(5000);
    expect(stalled.renderSimMs).toBe(buf.latest!.simMs);

    // Race/demo restart (simMs wraps back to 0) resets buffer cleanly
    buf.push(makeFrame(0), 5100);
    expect(buf.size).toBe(1);
    expect(buf.sample(5116).renderSimMs).toBe(0);
  });

  it('implements the exact 5-step non-oscillating GPU degradation ladder before 2D fallback', () => {
    expect(RACE_DEGRADATION_LADDER).toHaveLength(6);
    expect(getRaceDegradationProfile(0)).toMatchObject({
      dprCap: 1.5,
      shadows: true,
      labelLimit: 24,
      particleScale: 1.0,
      fallback2d: false,
    });
    expect(getRaceDegradationProfile(1).dprCap).toBe(1.0);
    expect(getRaceDegradationProfile(2).shadows).toBe(false);
    expect(getRaceDegradationProfile(3).labelLimit).toBe(8);
    expect(getRaceDegradationProfile(4).particleScale).toBeLessThan(0.5);
    expect(getRaceDegradationProfile(5).fallback2d).toBe(true);
    expect(getRaceDegradationProfile(99).level).toBe(5);
  });

  it('builds all 10x5=50 deterministic canonical track JSONs (25 open + 25 closed) with geometry features', () => {
    const revs = new Set<string>();
    for (const system of RACE_TRACK_IDS) {
      for (let variant = 0; variant < 5; variant++) {
        const a = buildCanonicalTrackJson(system, variant);
        const b = buildCanonicalTrackJson(system, variant);
        expect(a.geometryRev).toBe(b.geometryRev);
        expect(a.geometryRev.length).toBeGreaterThan(8);
        expect(a.closed).toBe(isClosedRaceTrack(system));
        revs.add(a.geometryRev);
        expect(a.startHalfWidthMm).toBe(18_500);
        expect(a.narrowZones).toHaveLength(2);
        expect(a.narrowZones[0]?.halfWidthMm).toBe(3_150);
        expect(a.wormCraters).toHaveLength(4);
        expect(a.asteroidAnchorsT).toHaveLength(7);
        expect(a.nebulaeT).toHaveLength(3);
        expect(a.crates).toHaveLength(12);
      }
    }
    expect(RACE_OPEN_TRACK_IDS).toHaveLength(5);
    expect(RACE_CLOSED_TRACK_IDS).toHaveLength(5);
    expect(revs.size).toBe(50);
  });

  it('replays recorded 10 Hz demo fixture across countdown, running (with worm/shield/finish), and podium', () => {
    const cd = sampleRace3DDemoPlayback(2_000, 'stanton', 0);
    expect(cd.snapshot.proto).toBe(RACE_LIVE_PROTO);
    expect(cd.snapshot.phase).toBe('countdown');
    expect(cd.snapshot.podium).toBeUndefined();

    const running = sampleRace3DDemoPlayback(30_000, 'pyro', 2);
    expect(running.snapshot.phase).toBe('running');
    expect(running.snapshot.podium).toBeUndefined();
    expect(running.events.some((e) => e.kind === 'worm')).toBe(true);
    expect(running.events.some((e) => e.kind === 'shield' && e.blocked === 'worm')).toBe(true);

    const finished = sampleRace3DDemoPlayback(52_000, 'stanton', 0);
    expect(finished.snapshot.phase).toBe('finished');
    expect(finished.snapshot.podium).toHaveLength(3);
    expect(finished.events.some((e) => e.kind === 'finish')).toBe(true);
  });

  it('keeps all SQP-031 Three.js & renderer modules deterministic, CDN-free, lazy-loaded, and fixed-horizon', () => {
    const files = [
      'packages/suit-renderers/src/race-3d-contract.ts',
      'packages/suit-renderers/src/race-event-feed.ts',
      'packages/suit-renderers/src/race-tracks-data.ts',
      'packages/suit-renderers/src/race-track-blueprint.ts',
      'packages/suit-renderers/src/race-audio-engine.ts',
      'packages/suit-renderers/src/race-3d-demo-fixture.ts',
      'apps/suit-overlay/src/three/race/ships3d.ts',
      'apps/suit-overlay/src/three/race/tracks3d.ts',
      'apps/suit-overlay/src/three/race/audio3d.ts',
      'apps/suit-overlay/src/three/race/QuantumRace3DStage.tsx',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never call Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//);
    }

    const overlaySrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/RaceOverlay.tsx'),
      'utf8',
    );
    const stageSrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/three/race/QuantumRace3DStage.tsx'),
      'utf8',
    );
    expect(overlaySrc).toContain("import('../three/race/QuantumRace3DStage')");
    expect(overlaySrc).toContain('unsupportedProto');
    expect(overlaySrc).toContain('degradation.fallback2d');
    expect(stageSrc).toContain('WORLD_UP');
    expect(stageSrc).toContain("cur.reducedMotion ? 'global'");
    // Re-emissions share the cue on the envelope (or the payload), not the `seq`.
    expect(overlaySrc).toContain('env.cue ?? ev.cue');
    // VFX/audio read events by absolute serial, so the capped buffer never stalls them.
    expect(stageSrc).toContain('takeNewRaceEvents(');
    expect(overlaySrc).toContain('eventsTotal={activeEventsTotal}');
  });

  it('validates every snapshot and all 11 event kinds of the Rust golden fixture (ADR-0024 consumer parity)', () => {
    const fixture = JSON.parse(
      readFileSync(resolve(ROOT, 'tests/fixtures/suit-race-proto1.json'), 'utf8'),
    ) as {
      snapshot: RaceLiveSnapshot;
      snapshots: RaceLiveSnapshot[];
      events: RaceLiveEvent[];
    };

    // 1. Top-level finished La Caja snapshot (prizeAmount: null -> "LA CAJA", never "+0")
    const top = sanitizeRaceLiveSnapshot(fixture.snapshot);
    expect(top).not.toBeNull();
    expect(top?.phase).toBe('finished');
    expect(top?.podium[0]?.slot).toBe(0);
    expect(top?.podium[0]?.simMs).toBe(119_900);
    expect(top?.podium[0]?.prizeAmount).toBeUndefined();
    expect(formatRacePodiumPrize(top!.podium[0]!, top?.prizeKind, 'es')).toBe('LA CAJA');

    // 2. All lifecycle snapshots (countdown, cancelled, finished with skipped 2nd-place null payout)
    expect(fixture.snapshots.map((s) => s.phase)).toEqual(['countdown', 'cancelled', 'finished']);
    for (const raw of fixture.snapshots) {
      const s = sanitizeRaceLiveSnapshot(raw);
      expect(s).not.toBeNull();
      expect(s?.phase).toBe(raw.phase);
      for (const p of s?.podium ?? []) expect(p.prizeAmount).not.toBe(0);
    }
    const finishedSnap = sanitizeRaceLiveSnapshot(fixture.snapshots[2]);
    expect(finishedSnap?.podium).toHaveLength(3);
    expect(formatRacePodiumPrize(finishedSnap!.podium[0]!, finishedSnap?.prizeKind, 'es')).toBe(
      '+550 QC',
    );
    // Skipped payout (`prizeAmount: null`) MUST suppress numeric reward (never "+0 QC")
    expect(
      formatRacePodiumPrize(finishedSnap!.podium[1]!, finishedSnap?.prizeKind, 'es'),
    ).toBeNull();
    expect(formatRacePodiumPrize(finishedSnap!.podium[2]!, finishedSnap?.prizeKind, 'es')).toBe(
      '+150 QC',
    );

    // 3. All 11 ADR-0024 event kinds including Rust wire fields (fromTick/untilTick, fromRank, nullable bySlot)
    expect(fixture.events.map((e) => e.kind)).toEqual([
      'turbo',
      'collision',
      'worm',
      'explosion',
      'shield',
      'blackHole',
      'crate',
      'missile',
      'phaseJump',
      'finish',
      'phase',
    ]);
    const bh = fixture.events.find((e) => e.kind === 'blackHole');
    expect(bh && bh.kind === 'blackHole' ? [bh.fromTick, bh.untilTick] : []).toEqual([1200, 1230]);
    const pj = fixture.events.find((e) => e.kind === 'phaseJump');
    expect(pj && pj.kind === 'phaseJump' ? [pj.fromRank, pj.toRank] : []).toEqual([4, 3]);
    const crateEv = fixture.events.find((e) => e.kind === 'crate');
    expect(crateEv && crateEv.kind === 'crate' ? crateEv.bySlot : null).toBe(0);

    // Verify describeRaceEvent handles every golden fixture event cleanly without throwing
    for (const ev of fixture.events) {
      expect(() => describeRaceEvent(ev, top!.grid, 'es')).not.toThrow();
    }
  });
});

describe('SQP-038 Quantum Race 5 closed circuits, customizable laps, and music selection', () => {
  it('wraps lapT and tracks currentLap cleanly across multi-lap closed circuits', () => {
    expect(clampRaceLaps(5, false)).toBe(1);
    expect(clampRaceLaps(undefined, true)).toBe(3);
    expect(clampRaceLaps(0, true)).toBe(3);
    expect(clampRaceLaps(10, true)).toBe(10);
    expect(clampRaceLaps(99, true)).toBe(10);

    const grid = [
      { pilotId: 'p0', displayName: 'Alpha', shipId: 'falcon', slot: 0, shielded: true },
    ] as const;
    const lapLengthMm = 1_000_000;
    const totalLengthMm = lapLengthMm * 3;
    const prev: RaceLiveFrame = {
      tick: 10,
      simMs: 1000,
      p: [[0, 950_000, 0, 100_000, 0]],
    };
    const next: RaceLiveFrame = {
      tick: 11,
      simMs: 1100,
      p: [[0, 1_050_000, 0, 100_000, 0]],
    };

    // At alpha=0.25 -> sMm = 975_000 -> still Lap 1, lapT = 0.975
    const lap1 = interpolateRaceFrames(grid, totalLengthMm, prev, next, 1025, new Map(), {
      closed: true,
      laps: 3,
      lapLengthMm,
    });
    expect(lap1[0]?.currentLap).toBe(1);
    expect(lap1[0]?.lapT).toBeCloseTo(0.975, 5);
    expect(lap1[0]?.progress).toBeCloseTo(975_000 / 3_000_000, 5);

    // At alpha=0.75 -> sMm = 1_025_000 -> crossed into Lap 2, lapT = 0.025
    const lap2 = interpolateRaceFrames(grid, totalLengthMm, prev, next, 1075, new Map(), {
      closed: true,
      laps: 3,
      lapLengthMm,
    });
    expect(lap2[0]?.currentLap).toBe(2);
    expect(lap2[0]?.lapT).toBeCloseTo(0.025, 5);
    expect(lap2[0]?.progress).toBeCloseTo(1_025_000 / 3_000_000, 5);

    // Recorded multi-lap closed demo fixture scales total length to lapLengthMm * laps
    const demoClosed = sampleRace3DDemoPlayback(20_000, 'arccorp', 2, 'auto_tv', 5, 'hurston');
    expect(demoClosed.snapshot.track.closed).toBe(true);
    expect(demoClosed.snapshot.track.laps).toBe(5);
    expect(demoClosed.snapshot.track.lengthMm).toBe(
      (demoClosed.snapshot.track.lapLengthMm ?? 0) * 5,
    );
    expect(demoClosed.snapshot.musicTrack).toBe('hurston');
  });

  it('supports selectable built-in anthems (10 tracks), loopback audio validation, and URL params', () => {
    expect(RACE_MUSIC_TRACK_IDS).toHaveLength(12); // auto + 10 anthems + off
    expect(RACE_MUSIC_CATALOG).toHaveLength(10);
    expect(new Set(RACE_MUSIC_CATALOG.map((m) => m.title)).size).toBe(10);

    const audioSrc = readFileSync(
      resolve(ROOT, 'packages/suit-renderers/src/race-audio-engine.ts'),
      'utf8',
    );
    for (const entry of RACE_MUSIC_CATALOG) {
      expect(audioSrc).toContain(entry.title);
    }

    expect(normalizeRaceMusicTrack('ARCCORP')).toBe('arccorp');
    expect(normalizeRaceMusicTrack('off')).toBe('off');
    expect(normalizeRaceMusicTrack('unknown')).toBe('auto');

    expect(resolveEffectiveMusicTrack('auto', 'microtech')).toBe('microtech');
    expect(resolveEffectiveMusicTrack('grimhex', 'stanton')).toBe('grimhex');
    expect(resolveEffectiveMusicTrack('off', 'stanton')).toBeNull();

    // Loopback-only custom audio validation (never external URLs or path traversal)
    expect(isSafeLoopbackAudioUrl('/media/0123456789abcdef0123.mp3')).toBe(true);
    expect(isSafeLoopbackAudioUrl('/media/abcdef0123456789.ogg')).toBe(true);
    expect(isSafeLoopbackAudioUrl('/media/abcdef0123456789.wav')).toBe(true);
    expect(isSafeLoopbackAudioUrl('https://evil.example/song.mp3')).toBe(false);
    expect(isSafeLoopbackAudioUrl('/media/../secret.mp3')).toBe(false);
    expect(isSafeLoopbackAudioUrl('/media/0123456789abcdef.exe')).toBe(false);

    const parsed = readOverlayParams({
      pathname: '/overlay/race',
      search: '?demo=1&track=orison&laps=7&music=hurston',
    });
    expect(parsed.track).toBe('orison');
    expect(parsed.laps).toBe(7);
    expect(parsed.music).toBe('hurston');

    const clamped = readOverlayParams({
      pathname: '/overlay/race',
      search: '?demo=1&track=hurston&laps=42',
    });
    expect(clamped.laps).toBe(10);

    // Muse #132 review invariants: sanitizer derives `closed` from canonical track and enforces `lapLengthMm = round(lengthMm / laps)`
    const mismatchedClosed = sanitizeRaceLiveSnapshot({
      proto: 1,
      raceId: 'inv-1',
      phase: 'running',
      track: {
        system: 'stanton',
        variant: 0,
        size: 'large',
        lengthMm: 2_400_000,
        geometryRev: 'rev',
        closed: true,
        laps: 4,
        lapLengthMm: 100_000,
      },
      grid: [],
      tick: 1,
      simMs: 100,
      lastFrame: null,
      cosmeticSeed: 1,
    });
    expect(mismatchedClosed?.track.closed).toBe(false);
    expect(mismatchedClosed?.track.laps).toBe(1);
    expect(mismatchedClosed?.track.lapLengthMm).toBe(2_400_000);

    const mismatchedLapLen = sanitizeRaceLiveSnapshot({
      proto: 1,
      raceId: 'inv-2',
      phase: 'running',
      track: {
        system: 'arccorp',
        variant: 0,
        size: 'large',
        lengthMm: 3_000_000,
        geometryRev: 'rev',
        closed: false,
        laps: 3,
        lapLengthMm: 999_999_999,
      },
      grid: [],
      tick: 1,
      simMs: 100,
      lastFrame: null,
      cosmeticSeed: 1,
    });
    expect(mismatchedLapLen?.track.closed).toBe(true);
    expect(mismatchedLapLen?.track.laps).toBe(3);
    expect(mismatchedLapLen?.track.lapLengthMm).toBe(1_000_000);

    // Live races strictly obey Rust's `liveSnapshot.musicTrack` (demo selector & `?music=` are demo-only)
    const overlaySrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/RaceOverlay.tsx'),
      'utf8',
    );
    expect(overlaySrc).toContain(
      'musicTrack={params.demo ? demoMusicTrack : liveSnapshot.musicTrack}',
    );
  });
});

describe('SQP-079 Hangar OBS overlay SVG default & ?art= parameter', () => {
  it('defaults /overlay/hangar art mode to svg and supports ?art=vector and ?art=pixel', () => {
    const def = readOverlayParams({ pathname: '/overlay/hangar', search: '?token=t1' });
    expect(def.view).toBe('hangar');
    expect(def.art).toBe('svg');

    const vectorAlias = readOverlayParams({
      pathname: '/overlay/hangar',
      search: '?token=t1&art=vector',
    });
    expect(vectorAlias.art).toBe('svg');

    const pixelFallback = readOverlayParams({
      pathname: '/overlay/hangar',
      search: '?token=t1&art=pixel',
    });
    expect(pixelFallback.art).toBe('pixel');

    const unknownArt = readOverlayParams({
      pathname: '/overlay/hangar',
      search: '?token=t1&art=unknown',
    });
    expect(unknownArt.art).toBe('svg');

    // Ensure GameStageOverlay wires params.art rather than hardcoding pixel art
    const stageSrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/GameStageOverlay.tsx'),
      'utf8',
    );
    expect(stageSrc).toContain('artMode={params.art}');
    expect(stageSrc).not.toContain('artMode="pixel"');
  });
});
