import { describe, expect, it } from 'vitest';
import { pinDrawChannel, prizeConfirmation } from '../../apps/desktop/src/main/draw-guards';
import { ipcRequests, type IpcRequest } from '../../apps/desktop/src/shared/ipc';
import { answerTime, prizeTime } from '../../apps/desktop/src/shared/prize-time';
import en from '../../locales/en.json';
import es from '../../locales/es.json';

const madrid = 'Europe/Madrid';
const instant = Date.parse('2026-10-25T01:15:12.123Z');

describe('QR-065 prize response times', () => {
  it('uses the giveaway clock, including seconds, instead of the workstation clock', () => {
    expect(answerTime('2026-07-14T12:05:29', madrid)).toBe(Date.parse('2026-07-14T10:05:29Z'));
    expect(answerTime('2026-01-14T12:05', madrid)).toBe(Date.parse('2026-01-14T11:05Z'));
    expect(prizeTime(instant, madrid)).toContain('02:15:12 Europe/Madrid (01:15:12 UTC)');
  });

  it('refuses missing or repeated hours and supports an explicit UTC alternative', () => {
    for (const input of [
      '2026-03-29T02:12',
      '2026-10-25T02:15:12',
      '2026-10-25T03:12:60',
      '',
      '2026-02-29T14:00',
    ])
      expect(answerTime(input, madrid)).toBeNull();
    expect(answerTime('9999-12-31T12:00', 'UTC')).toBeNull();
    expect(answerTime('2026-04-05T01:45', 'Australia/Lord_Howe')).toBeNull();
    expect(answerTime('2026-10-25T01:15:12.123', 'UTC')).toBe(instant);
    expect(answerTime('2026-10-25T00:15:12.123', 'UTC')).toBe(instant - 3600000);
  });
});

const request: IpcRequest<'giveaway.prize'> = {
  action: 'claimed',
  mode: 'demo',
  seasonId: 7,
  opensAt: 1,
  note: 'private-evidence',
  respondedAt: instant,
  opId: '1234567890123456',
  expect: { drawId: 'draw', rank: 2, revision: 4 },
};
const status: Parameters<typeof prizeConfirmation>[0] = {
  mode: 'demo',
  season: {
    id: 7,
    opensAt: 1,
    name: 'Test season',
    timezone: madrid,
    closesAt: 2,
    drawAt: 3,
    prizeSummary: null,
    state: 'DRAW_FINALIZED',
  },
  prize: {
    drawId: 'draw',
    status: 'pending',
    currentRank: 2,
    revision: 4,
    closedAt: null,
    candidates: [
      { rank: 1, name: 'previous' },
      { rank: 2, name: 'reserve' },
    ],
    deadlineAt: instant,
    turnStartedAt: instant - 100,
    turnDeadlineAt: instant,
    perPersonWindows: true,
    contacts: [],
    contactedAt: null,
    claimedAt: null,
    prize: null,
    note: null,
  },
};

describe('QR-065 prize confirmation', () => {
  it.each([es, en])('binds the action to the right turn in locale %#', (dict) => {
    const tr = (key: string, vars: Record<string, string | number> = {}) => {
      const value = key
        .split('.')
        .reduce<unknown>((node, k) => (node as Record<string, unknown>)[k], dict);
      expect(typeof value, key).toBe('string');
      return String(value).replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k]));
    };
    const { respondedAt, ...base } = request;
    const cases = [
      [request, new Date(respondedAt!).toISOString()],
      [base, dict.confirm.giveawayPrize.now],
      [{ ...base, action: 'contacted', medium: 'email' }, dict.giveaway.media.email],
      [{ ...base, action: 'declined', reason: 'refused' }, dict.giveaway.declineReasons.refused],
      [{ ...base, action: 'delivered' }, dict.giveaway.prizeRank['2']],
    ] as const;
    for (const [payload, detail] of cases) {
      const message = prizeConfirmation(status, ipcRequests['giveaway.prize'].parse(payload), tr);
      for (const text of ['Test season', '@reserve', detail, dict.giveaway.prizeRank['2']])
        expect(message).toContain(text);
      expect(message).not.toMatch(/previous|private-evidence|undefined|\{\{/);
    }
  });

  it('rejects stale targets before a new dialog can name a different person', () => {
    for (const override of [{ rank: 1 }, { drawId: 'previous' }, { revision: 3 }])
      expect(() =>
        prizeConfirmation(
          status,
          { ...request, expect: { ...request.expect, ...override } },
          () => '',
        ),
      ).toThrow('prize turn changed');
  });

  it('rejects unrelated, missing and out-of-range action details at IPC', () => {
    for (const change of [
      { medium: 'other' },
      { action: 'declined' },
      { action: 'contacted' },
      { action: 'delivered' },
      { reason: 'expired' },
      { respondedAt: Number.MAX_SAFE_INTEGER },
      { note: ' x ' },
    ])
      expect(ipcRequests['giveaway.prize'].safeParse({ ...request, ...change }).success).toBe(
        false,
      );
  });

  it('refuses disconnected scopes and detects a replacement while confirmation is open', () => {
    const database = {};
    let scope: string | null = null;
    const channel = pinDrawChannel(() => ({ database, scope, channel: '42' }));
    expect(channel()).toBeNull();
    scope = '42#2';
    expect(channel).toThrow('draw connection changed');
  });
});
