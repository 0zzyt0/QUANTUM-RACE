import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptCoinWirePayload,
  sanitizeCoinPayload,
  sanitizeDataHackPayload,
  sanitizeMiningPayload,
} from '../../packages/suit-renderers/src/minigame-models';
import { sanitizeRacePayload } from '../../packages/suit-renderers/src/race-model';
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
