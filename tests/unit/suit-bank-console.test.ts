import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BANK_MAX_AMOUNT,
  classifyBankViewer,
  filterBankViewers,
  parseBankInt,
} from '../../apps/suit-desktop/src/components/bankModels';
import { NAV } from '../../apps/suit-desktop/src/nav';
import type { BankViewerRow } from '../../apps/suit-desktop/src/ipc';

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
