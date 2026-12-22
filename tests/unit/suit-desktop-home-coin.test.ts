import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARCADE_DECK_CARDS,
  deriveArcadeCardStatus,
} from '../../apps/suit-desktop/src/components/arcadeDeckModels';

const ROOT = resolve(__dirname, '../..');

describe('SQP-042 Home Arcade Mission Deck & CoinPage/HUD visual polish', () => {
  it('lists all 5 SUIT minigames with accurate live vs rehearsal engine wiring', () => {
    expect(ARCADE_DECK_CARDS).toHaveLength(5);
    const byRoute = new Map(ARCADE_DECK_CARDS.map((c) => [c.route, c]));

    expect(byRoute.get('race')?.mode).toBe('live');
    expect(byRoute.get('coin')?.mode).toBe('live');
    expect(byRoute.get('quiz')?.mode).toBe('live');
    expect(byRoute.get('mining')?.mode).toBe('rehearsal');
    expect(byRoute.get('datahack')?.mode).toBe('rehearsal');

    for (const card of ARCADE_DECK_CARDS) {
      expect(card.commands.length).toBeGreaterThan(0);
      for (const cmd of card.commands) {
        expect(cmd.startsWith('!'), `${card.route} command ${cmd} must start with !`).toBe(true);
        expect(cmd).not.toContain('!minar');
      }
    }
    expect(byRoute.get('quiz')?.commands).toEqual(['!unirse', '!A', '!B', '!C', '!D']);
    expect(byRoute.get('mining')?.commands).toEqual(['!unirse', '!1…!6']);
    expect(byRoute.get('datahack')?.commands).toContain('!unirse');
  });

  it('derives mission card readiness strictly from engine wiring and live stream state', () => {
    expect(deriveArcadeCardStatus({ mode: 'live' }, true)).toEqual({
      badge: 'online',
      labelKey: 'home.deck.modeLiveReady',
      pulse: true,
    });
    expect(deriveArcadeCardStatus({ mode: 'live' }, false)).toEqual({
      badge: 'standby',
      labelKey: 'home.deck.modeLiveWait',
      pulse: false,
    });
    expect(deriveArcadeCardStatus({ mode: 'rehearsal' }, true)).toEqual({
      badge: 'info',
      labelKey: 'home.deck.modeRehearsal',
      pulse: false,
    });
    expect(deriveArcadeCardStatus({ mode: 'rehearsal' }, false)).toEqual({
      badge: 'info',
      labelKey: 'home.deck.modeRehearsal',
      pulse: false,
    });
  });

  it('keeps new SQP-042 visual components deterministic and free of external URLs', () => {
    const files = [
      'apps/suit-desktop/src/components/CoinMedallionPreview.tsx',
      'apps/suit-desktop/src/components/ArcadeDeckPanel.tsx',
      'apps/suit-desktop/src/components/arcadeDeckModels.ts',
      'apps/suit-overlay/src/views/BalanceOverlay.tsx',
      'apps/suit-overlay/src/views/RankingOverlay.tsx',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never call Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//);
    }
  });
});
