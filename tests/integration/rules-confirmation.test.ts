/**
 * QR-031: every reward-rules change is planned in the main process (before →
 * after), shown in a native dialog and saved only for the plan that was shown.
 * These tests cover the headless half (services); the dialog itself is Electron.
 */
import { describe, expect, it } from 'vitest';
import { getActiveConfig, type Db } from '@quantum-race/database';
import type { EconomyConfig } from '@quantum-race/shared';
import { createSeason } from '@quantum-race/ticket-engine';
import * as svc from '../../apps/desktop/src/main/services';
import { DEC_OPEN, JAN_OPEN, T0, memoryDb, openDecemberSeason } from '../helpers/db.js';

function edit(db: Db, patch: (c: EconomyConfig) => void): EconomyConfig {
  const c = structuredClone(getActiveConfig(db, T0));
  patch(c);
  return c;
}

function versions(db: Db): number {
  return db.$client.prepare('SELECT COUNT(*) FROM reward_rules').pluck().get() as number;
}

describe('QR-031 trusted confirmation for rule changes', () => {
  it('the plan lists exact before → after values and flags odds-affecting changes', async () => {
    const { db } = await memoryDb();
    const odds = svc.planRulesChange(
      db,
      edit(db, (c) => {
        c.tickets.giveawayQpPerTicket = 500;
        c.quiz.podiumTickets.first = 10;
      }),
      T0,
    );
    expect(odds.changes).toEqual([
      { path: 'quiz.podiumTickets.first', before: '6', after: '10' },
      { path: 'tickets.giveawayQpPerTicket', before: '1000', after: '500' },
    ]);
    expect(odds.affectsOdds).toBe(true);
    expect(odds.enablesPaidAdvantage).toBe(false);

    const loyaltyOnly = svc.planRulesChange(
      db,
      edit(db, (c) => void (c.presence.loyaltyQpPerMinute.tier3 = 40)),
      T0,
    );
    expect(loyaltyOnly.affectsOdds).toBe(false);
    expect(loyaltyOnly.changes).toHaveLength(1);

    const gifts = svc.planRulesChange(
      db,
      edit(db, (c) => void c.giftSubscriptions.packages.pop()),
      T0,
    );
    expect(gifts.changes.map((c) => c.path)).toEqual(['giftSubscriptions.packages']);
  });

  it('an unchanged save is refused instead of creating an empty version', async () => {
    const { db } = await memoryDb();
    const plan = svc.planRulesChange(db, getActiveConfig(db, T0), T0);
    expect(() => svc.assertRulesChangeAllowed(plan)).toThrow(/nothing to save/);
    expect(() => svc.applyRulesChange(db, getActiveConfig(db, T0), plan.baseVersion, T0)).toThrow(
      expect.objectContaining({ code: 'NO_CHANGES' }),
    );
    expect(versions(db)).toBe(1);
  });

  it('a save confirmed against an older version is refused (no stale confirmation)', async () => {
    const { db } = await memoryDb();
    const first = edit(db, (c) => void (c.tickets.giveawayQpPerTicket = 900));
    const plan = svc.planRulesChange(db, first, T0);
    // Something else saves rules between the dialog and the write.
    svc.applyRulesChange(
      db,
      edit(db, (c) => void (c.presence.intervalMinutes = 10)),
      plan.baseVersion,
      T0,
    );
    expect(() => svc.applyRulesChange(db, first, plan.baseVersion, T0)).toThrow(
      expect.objectContaining({ code: 'CONFLICT' }),
    );
    expect(getActiveConfig(db, T0).tickets.giveawayQpPerTicket).toBe(1000);
  });

  it('payment-linked advantages cannot be switched on while a season is open', async () => {
    const { db } = await memoryDb();
    const season = openDecemberSeason(db);
    const cfg = edit(db, (c) => void (c.tickets.loyaltyBonus.enabled = true));
    const plan = svc.planRulesChange(db, cfg, T0);
    expect(plan).toMatchObject({ enablesPaidAdvantage: true, openSeason: { id: season.id } });
    expect(() => svc.assertRulesChangeAllowed(plan)).toThrow(/PAID_ADVANTAGE_MID_SEASON/);
    expect(() => svc.applyRulesChange(db, cfg, plan.baseVersion, T0)).toThrow(
      expect.objectContaining({ code: 'RULES_FROZEN' }),
    );
    expect(getActiveConfig(db, T0).tickets.loyaltyBonus.enabled).toBe(false);
    // Turning it OFF never needs to wait for the season to end.
    const shieldOff = svc.planRulesChange(
      db,
      edit(db, (c) => void (c.quiz.subscriberShieldEnabled = false)),
      T0,
    );
    expect(shieldOff.enablesPaidAdvantage).toBe(false);
  });

  it('between seasons the switch can be enabled, and the audit log records every change', async () => {
    const { db } = await memoryDb();
    const cfg = edit(db, (c) => {
      c.tickets.loyaltyBonus.enabled = true;
      c.tickets.maxTicketsPerSeason = 50;
    });
    const plan = svc.planRulesChange(db, cfg, T0);
    expect(plan.openSeason).toBeNull();
    const saved = svc.applyRulesChange(db, cfg, plan.baseVersion, T0);
    expect(saved.version).toBe(2);
    const payload = JSON.parse(
      db.$client
        .prepare(
          `SELECT payload_json FROM audit_logs WHERE action = 'reward_rules.updated' ORDER BY id DESC`,
        )
        .pluck()
        .get() as string,
    );
    expect(payload).toMatchObject({
      fromVersion: 1,
      toVersion: 2,
      affectsOdds: true,
      openSeasonId: null,
      paidAdvantageToggles: { loyaltyBonusEnabled: true },
      changes: [
        { path: 'tickets.loyaltyBonus.enabled', before: 'false', after: 'true' },
        { path: 'tickets.maxTicketsPerSeason', before: 'null', after: '50' },
      ],
    });
  });

  it('the entry window is fixed once a season leaves DRAFT', async () => {
    const { db } = await memoryDb();
    const draft = createSeason(db, {
      name: 'Draft',
      opensAt: DEC_OPEN,
      closesAt: JAN_OPEN,
      drawAt: JAN_OPEN + 3600_000,
      timezone: 'Europe/Madrid',
      actor: 't',
      at: T0,
    });
    // A DRAFT can still be corrected...
    db.$client.exec(
      `UPDATE giveaway_seasons SET closes_at = closes_at + 60000 WHERE id = ${draft.id}`,
    );
    db.$client.exec(`DELETE FROM giveaway_seasons WHERE id = ${draft.id}`);
    // ...an OPEN season cannot move its cutoff, draw date or timezone.
    const open = openDecemberSeason(db);
    for (const set of [
      'closes_at = closes_at + 60000',
      'draw_at = draw_at + 60000',
      'opens_at = opens_at - 60000',
      "timezone = 'UTC'",
    ]) {
      expect(
        () => db.$client.exec(`UPDATE giveaway_seasons SET ${set} WHERE id = ${open.id}`),
        set,
      ).toThrow(/SEASON_LOCKED/);
    }
  });
});
