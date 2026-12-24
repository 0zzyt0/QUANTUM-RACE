import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock('../../apps/suit-desktop/src/ipc/core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    invoke: invokeMock,
  };
});

import {
  BANK_MAX_AMOUNT,
  buildBankBulkInput,
  classifyBankViewer,
  extractBankErrorDetail,
  filterBankViewers,
  formatBankActionError,
  parseBankInt,
} from '../../apps/suit-desktop/src/components/bankModels';
import { NAV } from '../../apps/suit-desktop/src/nav';
import { economyIpc, type BankViewerRow } from '../../apps/suit-desktop/src/ipc';

const ROOT = resolve(process.cwd());

const SAMPLE_ROWS: BankViewerRow[] = [
  {
    userId: 1,
    twitchUserId: '101',
    login: 'guest_pilot',
    displayName: 'GuestPilot',
    isFollower: false,
    isSubscriber: false,
    subTier: null,
    isLive: false,
    quarantined: false,
    blacklisted: false,
    qc: 150,
    tickets: 0,
  },
  {
    userId: 2,
    twitchUserId: '102',
    login: 'green_follower',
    displayName: 'GreenFollower',
    isFollower: true,
    isSubscriber: false,
    subTier: null,
    isLive: true,
    quarantined: false,
    blacklisted: false,
    qc: 13_000,
    tickets: 5,
  },
  {
    userId: 3,
    twitchUserId: '103',
    login: 'purple_sub',
    displayName: 'PurpleSub',
    isFollower: true,
    isSubscriber: true,
    subTier: 'tier1',
    isLive: false,
    quarantined: false,
    blacklisted: false,
    qc: 54_000,
    tickets: 15,
  },
];

describe('SQP-070 BANCO Dock tab, color tiers, live yellow-dot filter, and COMMS-01 grid fix', () => {
  it('registers the dedicated bank route in the bottom Dock next to giveaway', () => {
    const routes = NAV.flat().map((item) => item.route);
    expect(routes).toContain('bank');
    expect(routes.indexOf('bank')).toBe(routes.indexOf('giveaway') + 1);
    expect(routes.indexOf('bank')).toBeLessThan(routes.indexOf('obs'));
  });

  it('classifies viewers into subscriber (purple), follower (green), and guest (gray)', () => {
    expect(classifyBankViewer(SAMPLE_ROWS[0]!)).toBe('guest');
    expect(classifyBankViewer(SAMPLE_ROWS[1]!)).toBe('follower');
    expect(classifyBankViewer(SAMPLE_ROWS[2]!)).toBe('subscriber');

    // Lapsed subscriber who still follows drops cleanly back to green (follower)
    expect(classifyBankViewer({ isSubscriber: false, isFollower: true })).toBe('follower');
    // Lapsed subscriber who unfollowed drops cleanly to gray (guest)
    expect(classifyBankViewer({ isSubscriber: false, isFollower: false })).toBe('guest');
  });

  it('filters bank viewers accurately by live presence and membership tier', () => {
    expect(filterBankViewers(SAMPLE_ROWS, 'all')).toHaveLength(3);
    expect(filterBankViewers(SAMPLE_ROWS, 'live').map((r) => r.login)).toEqual(['green_follower']);
    expect(filterBankViewers(SAMPLE_ROWS, 'subscriber').map((r) => r.login)).toEqual([
      'purple_sub',
    ]);
    expect(filterBankViewers(SAMPLE_ROWS, 'follower').map((r) => r.login)).toEqual([
      'green_follower',
    ]);
    expect(filterBankViewers(SAMPLE_ROWS, 'guest').map((r) => r.login)).toEqual(['guest_pilot']);
  });

  it('parses bank integer amounts strictly within safe bounds', () => {
    expect(parseBankInt('0', 0)).toBe(0);
    expect(parseBankInt('0', 1)).toBeNull();
    expect(parseBankInt('13000', 0)).toBe(13_000);
    expect(parseBankInt('-5', 0)).toBeNull();
    expect(parseBankInt('12.5', 0)).toBeNull();
    expect(parseBankInt(String(BANK_MAX_AMOUNT + 1), 0)).toBeNull();
  });

  it('prevents COMMS-01 header overlap by using a 2-column desktop grid and wrapping SuitPanel header', () => {
    const desktopCss = readFileSync(resolve(ROOT, 'apps/suit-desktop/src/styles.css'), 'utf8');
    const uiCss = readFileSync(resolve(ROOT, 'packages/suit-ui/src/components.css'), 'utf8');
    expect(desktopCss).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(uiCss).toContain('flex-wrap: wrap;');
    expect(uiCss).toContain('white-space: nowrap;');
  });
});

describe('SQP-075 unified economy_bank_bulk_action IPC contract & concrete UI errors', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('builds unified camelCase onlyLive payloads for credit, seize, and zeroAll', () => {
    const creditLive = buildBankBulkInput('creditAll', {
      kind: 'qc',
      amount: 500,
      onlyLive: true,
      zeroAllQc: true,
      zeroAllTickets: true,
    });
    expect(creditLive).toEqual({ type: 'credit', kind: 'qc', amount: 500, onlyLive: true });
    expect('only_live' in creditLive).toBe(false);

    const creditAll = buildBankBulkInput('creditAll', {
      kind: 'tickets',
      amount: 5,
      onlyLive: false,
      zeroAllQc: true,
      zeroAllTickets: true,
    });
    expect(creditAll).toEqual({ type: 'credit', kind: 'tickets', amount: 5, onlyLive: false });

    const seizeLive = buildBankBulkInput('seizeAll', {
      kind: 'qc',
      amount: 250,
      onlyLive: true,
      zeroAllQc: true,
      zeroAllTickets: true,
    });
    expect(seizeLive).toEqual({ type: 'seize', kind: 'qc', amount: 250, onlyLive: true });

    const zeroAll = buildBankBulkInput('zeroAll', {
      kind: 'qc',
      amount: 0,
      onlyLive: true,
      zeroAllQc: true,
      zeroAllTickets: false,
    });
    expect(zeroAll).toEqual({ type: 'zeroAll', qc: true, tickets: false, onlyLive: false });
  });

  it('sends the exact unified payload through economyIpc.bankBulkAction', async () => {
    invokeMock.mockResolvedValue({ users: 1, changed: 1, totalMoved: 500 });
    const input = buildBankBulkInput('creditAll', {
      kind: 'qc',
      amount: 500,
      onlyLive: true,
      zeroAllQc: true,
      zeroAllTickets: true,
    });
    const summary = await economyIpc.bankBulkAction(input, 'Bonus directo');
    expect(summary).toEqual({ users: 1, changed: 1, totalMoved: 500 });
    expect(invokeMock).toHaveBeenCalledWith('economy_bank_bulk_action', {
      input: { type: 'credit', kind: 'qc', amount: 500, onlyLive: true },
      reason: 'Bonus directo',
    });
  });

  it('surfaces concrete sanitized details instead of generic failure text', () => {
    const t = (key: string, params?: Record<string, string | number>) =>
      params?.detail ? `${key}:${params.detail}` : key;

    // Raw Tauri IPC argument rejection string (SQP-075 root cause)
    const rawTauriErr =
      'invalid args `input` for command `economy_bank_bulk_action`: missing field `only_live`';
    const rendered = formatBankActionError(rawTauriErr, t);
    expect(rendered).toBe(`bank.errors.actionFailedWithDetail:${rawTauriErr}`);

    // Domain IpcErrors keep specific guidance or include code + message
    expect(formatBankActionError({ code: 'AUDIT_REASON_REQUIRED', message: 'too short' }, t)).toBe(
      'bank.errors.reasonRequired',
    );
    expect(formatBankActionError({ code: 'OUT_OF_RANGE', message: 'too large' }, t)).toBe(
      'bank.errors.invalidAmount',
    );
    expect(formatBankActionError({ code: 'CONFLICT', message: 'changed' }, t)).toBe(
      'bank.errors.identityChanged',
    );
    expect(
      formatBankActionError(
        { code: 'INVALID_ARGUMENT', message: 'select at least one balance' },
        t,
      ),
    ).toBe('bank.errors.actionFailedWithDetail:INVALID_ARGUMENT: select at least one balance');

    // Standard Error & fallback
    expect(formatBankActionError(new Error('SQLite busy\nretry later'), t)).toBe(
      'bank.errors.actionFailedWithDetail:SQLite busy retry later',
    );
    expect(extractBankErrorDetail({})).toBeNull();
    expect(formatBankActionError({}, t)).toBe('bank.errors.actionFailed');
  });

  it('keeps es.json and en.json bank error detail keys in sync', () => {
    const es = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-desktop/src/locales/es.json'), 'utf8'),
    );
    const en = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-desktop/src/locales/en.json'), 'utf8'),
    );
    expect(Object.keys(es.bank.errors).sort()).toEqual(Object.keys(en.bank.errors).sort());
    expect(es.bank.errors.actionFailedWithDetail).toContain('{{detail}}');
    expect(en.bank.errors.actionFailedWithDetail).toContain('{{detail}}');
    expect(es.bank.errors.loadFailedWithDetail).toContain('{{detail}}');
    expect(en.bank.errors.loadFailedWithDetail).toContain('{{detail}}');
  });
});
