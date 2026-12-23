import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BALANCE_KINDS,
  RESET_ALL_PHRASE,
  balanceErrorKey,
  canResetTickets,
  isResetSelectionValid,
  signedAdjustAmount,
} from '../../apps/suit-desktop/src/components/balanceAdminModels';
import es from '../../apps/suit-desktop/src/locales/es.json';
import en from '../../apps/suit-desktop/src/locales/en.json';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

function leafKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => leafKeys(v, prefix ? `${prefix}.${k}` : k));
}

describe('SQP-062 balance administration', () => {
  it('signs whole positive amounts and rejects anything else', () => {
    expect(signedAdjustAmount('250', 'add')).toEqual({ ok: true, amount: 250 });
    expect(signedAdjustAmount(' 7 ', 'remove')).toEqual({ ok: true, amount: -7 });
    for (const bad of ['', '0', '-5', '1.5', '1e3', 'abc', '9007199254740992']) {
      expect(signedAdjustAmount(bad, 'add').ok).toBe(false);
    }
  });

  it('allows resetting Tickets only in demo, and needs one balance selected', () => {
    expect(canResetTickets('demo')).toBe(true);
    expect(canResetTickets('production')).toBe(false);
    expect(canResetTickets(null)).toBe(false);
    expect(isResetSelectionValid(false, false)).toBe(false);
    expect(isResetSelectionValid(true, false)).toBe(true);
    expect(RESET_ALL_PHRASE).toBe('RESET');
    expect([...BALANCE_KINDS]).toEqual(['qc', 'tickets']);
  });

  it('maps Rust error codes to localized keys', () => {
    const err = (code: string) => ({ code, message: '' });
    expect(balanceErrorKey(err('INSUFFICIENT_QP')).key).toBe('balances.errors.insufficient');
    expect(balanceErrorKey(err('NEGATIVE_BALANCE')).key).toBe('balances.errors.insufficient');
    expect(balanceErrorKey(err('CONFLICT')).key).toBe('balances.errors.conflict');
    expect(balanceErrorKey(err('INVALID_STATE_TRANSITION')).key).toBe('balances.errors.notAllowed');
    expect(balanceErrorKey(err('AUDIT_REASON_REQUIRED')).key).toBe('viewers.errors.reasonTooShort');
    expect(balanceErrorKey(err('WHATEVER')).key).toBe('balances.errors.generic');
    expect(balanceErrorKey(new Error('x')).key).toBe('balances.errors.generic');
  });

  it('has the same balances keys in Spanish and English', () => {
    const esKeys = leafKeys(es.balances).sort();
    expect(esKeys.length).toBeGreaterThan(20);
    expect(leafKeys(en.balances).sort()).toEqual(esKeys);
  });

  it('calls registered Tauri commands and writes only from the confirmation dialog', () => {
    const ipc = read('apps/suit-desktop/src/ipc/economy.ts');
    const lib = read('apps/suit-desktop/src-tauri/src/lib.rs');
    for (const cmd of ['economy_adjust_balance', 'economy_reset_balances']) {
      expect(ipc).toContain(`'${cmd}'`);
      expect(lib).toContain(`commands::${cmd},`);
    }
    const panel = read('apps/suit-desktop/src/components/BalanceAdminPanel.tsx');
    expect(panel).toContain('<SuitModal');
    const submit = panel.indexOf('const submit');
    expect(submit).toBeGreaterThan(0);
    expect(panel.indexOf('economyIpc.adjustBalance(')).toBeGreaterThan(submit);
    expect(panel.indexOf('economyIpc.resetBalances(')).toBeGreaterThan(submit);
    expect(read('apps/suit-desktop/src/components/ViewerControlPanel.tsx')).toContain(
      '<BalanceAdminPanel',
    );
  });
});
