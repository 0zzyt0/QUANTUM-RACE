import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  sanitizeDataHackPayload,
  type DataHackOverlayPayload,
} from '../../packages/suit-renderers/src/minigame-models';
import {
  DISK_SECTOR_COUNT,
  buildCodeStreamLines,
  buildDataHackOsTelemetry,
  buildDiskSectors,
  buildMatrixColumns,
  getScrambleGlyph,
} from '../../apps/suit-overlay/src/views/datahackOsModels';

const ROOT = resolve(__dirname, '../..');

describe('SQP-065 DataHack QUANTUM-OS disk-decryption overlay models', () => {
  it('cracks disk sectors deterministically from 0% to 100% and seals on no-winner', () => {
    const start = buildDiskSectors(0, 'running', false, 0, 20261214);
    expect(start).toHaveLength(DISK_SECTOR_COUNT);
    expect(start.filter((s) => s.state === 'cracked')).toHaveLength(0);
    expect(start.filter((s) => s.state === 'scanning').length).toBeGreaterThan(0);

    const mid = buildDiskSectors(50, 'running', false, 3, 20261214);
    expect(mid.filter((s) => s.state === 'cracked')).toHaveLength(12);
    // Deterministic across repeated calls
    expect(buildDiskSectors(50, 'running', false, 3, 20261214)).toEqual(mid);

    const unlocked = buildDiskSectors(60, 'reveal', false, 5, 20261214);
    expect(unlocked.every((s) => s.state === 'cracked')).toBe(true);

    const sealed = buildDiskSectors(50, 'finished', true, 5, 20261214);
    expect(sealed.every((s) => s.state === 'sealed')).toBe(true);
  });

  it('produces localized QUANTUM-OS telemetry for every lifecycle phase', () => {
    const running = buildDataHackOsTelemetry({
      phase: 'running',
      progressPct: 40,
      participantCount: 12,
      noWinner: false,
      winnerDisplayName: null,
      tick: 4,
      seed: 42,
      lang: 'es',
    });
    expect(running.osName).toBe('QUANTUM-OS v4.9');
    expect(running.tone).toBe('intrusion');
    expect(running.unlocked).toBe(false);
    expect(running.diskStateLabel).toContain('DESENCRIPTANDO DISCO');
    expect(running.hashRateLabel).toMatch(/GH\/s$/);

    const won = buildDataHackOsTelemetry({
      phase: 'reveal',
      progressPct: 100,
      participantCount: 12,
      noWinner: false,
      winnerDisplayName: 'CmdrNova',
      tick: 8,
      seed: 42,
      lang: 'es',
    });
    expect(won.tone).toBe('unlocked');
    expect(won.unlocked).toBe(true);
    expect(won.diskStateLabel).toContain('DISCO DESENCRIPTADO');

    const sealed = buildDataHackOsTelemetry({
      phase: 'finished',
      progressPct: 55,
      participantCount: 12,
      noWinner: true,
      winnerDisplayName: null,
      tick: 9,
      seed: 42,
      lang: 'en',
    });
    expect(sealed.tone).toBe('sealed');
    expect(sealed.unlocked).toBe(false);
    expect(sealed.diskStateLabel).toContain('DISK SEALED');
  });

  it('generates live code stream lines strictly without leaking secret words before reveal', () => {
    const smuggled: DataHackOverlayPayload = {
      phase: 'running',
      participantCount: 9,
      followerOnly: true,
      category: 'Naves UEE',
      prizeLabel: '1.500 QC',
      maskedPattern: 'C _ R R _ C K',
      wildcardsUsed: 1,
      wildcardsTotal: 3,
      revealedLetters: ['C'],
      recentAttempts: [],
      revealedWord: 'CARRACK',
      winnerDisplayName: 'SecretLeaker',
    };
    const sanitized = sanitizeDataHackPayload(smuggled);
    expect(sanitized.revealedWord).toBeNull();
    expect(sanitized.winnerDisplayName).toBeNull();

    const lines = buildCodeStreamLines({
      phase: sanitized.phase,
      progressPct: 57,
      revealed: 4,
      totalLetters: 7,
      participantCount: sanitized.participantCount,
      wildcardsUsed: sanitized.wildcardsUsed,
      wildcardsTotal: sanitized.wildcardsTotal,
      category: sanitized.category,
      prizeLabel: sanitized.prizeLabel,
      winnerDisplayName: sanitized.winnerDisplayName,
      noWinner: false,
      tick: 12,
      seed: 99,
      lang: 'es',
    });
    expect(lines).toHaveLength(9);
    const joined = lines.map((l) => `${l.prefix} ${l.text}`).join('\n');
    expect(joined).not.toContain('CARRACK');
    expect(joined).not.toContain('SecretLeaker');
    expect(joined).toContain('1.500 QC');
  });

  it('keeps scramble glyphs static when reducedMotion disables animation and deterministic when active', () => {
    expect(getScrambleGlyph(0, 5, 123, false)).toBe('·');
    const a = getScrambleGlyph(2, 10, 123, true);
    const b = getScrambleGlyph(2, 10, 123, true);
    expect(a).toBe(b);
    expect(a.length).toBe(1);

    const cols = buildMatrixColumns(20261214, 14);
    expect(cols).toHaveLength(14);
    expect(buildMatrixColumns(20261214, 14)).toEqual(cols);
  });

  it('stays 100% deterministic (zero Math.random) and free of external URLs across all SQP-065 files', () => {
    const files = [
      'apps/suit-overlay/src/views/datahackOsModels.ts',
      'apps/suit-overlay/src/views/DataHackDiskVault.tsx',
      'apps/suit-overlay/src/views/DataHackOverlay.tsx',
      'apps/suit-overlay/src/views/styles-datahack-os.css',
      'apps/suit-overlay/src/audio/datahackAudio.ts',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never call Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//);
    }
  });
});
