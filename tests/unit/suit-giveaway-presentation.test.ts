import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyGiveawayUrgency,
  computeGiveawaySharePct,
  computeGiveawayWindowProgressPct,
  deriveGiveawayStepStates,
  formatGiveawayCountdown,
} from '../../apps/suit-desktop/src/components/giveawayPresentationModels';
import {
  MINING_CONFIG_BOUNDS,
  validateMiningConfig,
} from '../../apps/suit-desktop/src/components/minigameConsoleModels';
import { sanitizeGiveawayPayload } from '../../apps/suit-overlay/src/protocol';
import { buildGiveawayPresentation } from '../../apps/suit-overlay/src/views/viewHelpers';

const ROOT = resolve(import.meta.dirname, '..', '..');

describe('SQP-051 Giveaway presentation, Mining bounds alignment & Muse #140 polish', () => {
  it('maps live giveaway states to clear 4-step operator & overlay lifecycle indicators', () => {
    expect(deriveGiveawayStepStates('open').map((s) => s.status)).toEqual([
      'active',
      'pending',
      'pending',
      'pending',
    ]);
    expect(deriveGiveawayStepStates('closed').map((s) => s.status)).toEqual([
      'done',
      'done',
      'active',
      'pending',
    ]);
    expect(deriveGiveawayStepStates('drawn').map((s) => s.status)).toEqual([
      'done',
      'done',
      'done',
      'active',
    ]);
    expect(deriveGiveawayStepStates('no_winner').map((s) => s.status)).toEqual([
      'done',
      'done',
      'done',
      'halted',
    ]);
    expect(deriveGiveawayStepStates('cancelled').map((s) => s.status)).toEqual([
      'done',
      'halted',
      'pending',
      'pending',
    ]);
  });

  it('computes giveaway countdown, urgency, window progress and ticket share deterministically', () => {
    expect(formatGiveawayCountdown(0)).toBe('00:00:00');
    expect(formatGiveawayCountdown(90_061_000)).toBe('1d 01:01:01');
    expect(classifyGiveawayUrgency(null)).toBe('normal');
    expect(classifyGiveawayUrgency(60_000)).toBe('final');
    expect(classifyGiveawayUrgency(600_000)).toBe('soon');
    expect(classifyGiveawayUrgency(3_600_000)).toBe('normal');

    expect(computeGiveawayWindowProgressPct(1_000, 11_000, 6_000)).toBe(50);
    expect(computeGiveawayWindowProgressPct(1_000, 11_000, 50_000)).toBe(100);
    expect(computeGiveawayWindowProgressPct(11_000, 1_000, 6_000)).toBeNull();

    expect(computeGiveawaySharePct(25, 100)).toBe('25.0%');
    expect(computeGiveawaySharePct(3, 100)).toBe('3.00%');
    expect(computeGiveawaySharePct(0, 100)).toBeNull();
  });

  it('strips both winnerDisplayName and winnerWeight before drawn and surfaces live SQP-049 fields safely', () => {
    const preDraw = sanitizeGiveawayPayload({
      name: 'Mensual',
      state: 'closed',
      isPublic: false,
      prizeLabel: 'Nave Aegis',
      participantCount: 15,
      totalWeight: 80,
      entryCommand: '!registrar',
      winnerDisplayName: 'LeakedWinner',
      winnerWeight: 20,
      excludedCount: 2,
    });
    expect(preDraw.winnerDisplayName).toBeNull();
    expect(preDraw.winnerWeight).toBeNull();

    const closedView = buildGiveawayPresentation(preDraw, 'es', 1_000_000);
    expect(closedView.entryCommand).toBe('!registrar N');
    expect(closedView.winnerWeightSummary).toBeNull();
    expect(closedView.statusBanner).toContain('cerradas');
    expect(closedView.excludedNote).toContain('2');

    const drawnView = buildGiveawayPresentation(
      {
        name: 'Mensual',
        state: 'drawn',
        isPublic: false,
        prizeLabel: 'Nave Aegis',
        participantCount: 15,
        totalWeight: 80,
        entryCommand: '!registrar',
        winnerDisplayName: 'PilotOne',
        winnerWeight: 20,
        excludedCount: 1,
      },
      'en',
      1_000_000,
    );
    expect(drawnView.safe.winnerDisplayName).toBe('PilotOne');
    expect(drawnView.winnerWeightSummary).toBe('20 / 80 Tickets (25.0%)');
    expect(drawnView.excludedNote).toBe('1 ineligible excluded');

    const openPublicView = buildGiveawayPresentation(
      {
        name: 'Sorteo Comunidad',
        state: 'open',
        isPublic: true,
        prizeLabel: 'Pintura Estelar',
        participantCount: 12,
        totalWeight: 12,
        entryCommand: '!registrar',
        closesAtMs: 1_090_000,
      },
      'es',
      1_000_000,
    );
    expect(openPublicView.entryCommand).toBe('!registrar');
    expect(openPublicView.countdownText).toBe('00:01:30');
    expect(openPublicView.urgency).toBe('final');
  });

  it('aligns Mining rehearsal bounds with the live Rust engine (entry <= 10,000, QC prize <= 100,000)', () => {
    expect(MINING_CONFIG_BOUNDS.entryCostQc.max).toBe(10_000);
    expect(MINING_CONFIG_BOUNDS.prizeQc.max).toBe(100_000);
    expect(MINING_CONFIG_BOUNDS.consolationQc.max).toBe(100_000);

    expect(
      validateMiningConfig({
        entryCostQc: '10001',
        prizeKind: 'qc',
        prizeAmount: '50000',
        consolationKind: 'qc',
        consolationAmount: '500',
        penaltyQc: '100',
        roundDurationSec: '45',
      }),
    ).toMatchObject({ ok: false, field: 'entryCostQc', reason: 'outOfRange' });

    expect(
      validateMiningConfig({
        entryCostQc: '100',
        prizeKind: 'qc',
        prizeAmount: '100001',
        consolationKind: 'qc',
        consolationAmount: '500',
        penaltyQc: '100',
        roundDurationSec: '45',
      }),
    ).toMatchObject({ ok: false, field: 'prizeAmount', reason: 'outOfRange' });
  });

  it('wires real WebSocket link state on Race 3D Standby and keeps bottom Dock single-row safe', () => {
    const raceSrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/RaceOverlay.tsx'),
      'utf8',
    );
    const cssSrc = readFileSync(resolve(ROOT, 'apps/suit-desktop/src/styles.css'), 'utf8');

    expect(raceSrc).toContain('connected: wsConnected');
    expect(raceSrc).toContain('data-ws-state={wsState}');
    expect(raceSrc).toContain('CONNECTING TO SUIT');
    expect(cssSrc).toContain('flex-wrap: nowrap;');
    expect(cssSrc).toContain('overflow-x: auto;');

    const newFiles = [
      'apps/suit-desktop/src/components/giveawayPresentationModels.ts',
      'apps/suit-desktop/src/components/LiveGiveaway.tsx',
      'apps/suit-overlay/src/views/GiveawayOverlay.tsx',
    ];
    for (const rel of newFiles) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never call Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//i);
    }
  });
});
