/**
 * QR-056 — Ship Hangar: chat choice (`!nave`), availability, the ships shown in
 * the QUIZ! and the race. Cosmetic only: never a balance, ticket or chance.
 */
import { describe, expect, it } from 'vitest';
import { parseCommand } from '@quantum-race/chat-commands';
import { DEFAULT_SHIP, SHIP_IDS, shipFromName } from '@quantum-race/shared';
import { SessionHub } from '@quantum-race/overlay-server';
import { planRace } from '@quantum-race/race-engine';
import { getQpBalance } from '@quantum-race/quantum-economy';
import { handleChatCommand } from '../../apps/desktop/src/main/chat';
import {
  availableShips,
  chooseShip,
  demoRandomShips,
  hangarOverview,
  setShipEnabled,
  raceShips,
  shipsByLogin,
  shipsOf,
} from '../../apps/desktop/src/main/hangar';
import { memoryDb, T0, viewer } from '../helpers/db.js';

it('QR-066: recreational races respect ship choices and expose only roster names', async () => {
  const { db } = await memoryDb('demo');
  const a = viewer(db, 1),
    b = viewer(db, 2);
  chooseShip(db, a.id, 'lanza', T0);
  const pilots = [
    { name: 'PilotB', userId: b.id },
    { name: 'PilotA', userId: a.id },
  ];
  const frozen = raceShips(db, pilots);
  expect(frozen).toEqual({ PilotA: 'lance', PilotB: DEFAULT_SHIP });
  setShipEnabled(db, 'lance', false, 'owner', T0 + 1);
  expect(raceShips(db, pilots).PilotA).toBe(DEFAULT_SHIP);
  expect(frozen.PilotA).toBe('lance');
});
const tr = (k: string, v?: Record<string, unknown>) => `${k}${v?.ship ? `:${String(v.ship)}` : ''}`;
const chatter = (n: number) => ({
  twitchUserId: String(100000 + n),
  login: `pilot${n}`,
  displayName: `Pilot${n}`,
});

describe('QR-056 hangar', () => {
  it('names: aliases and ids, accents and case ignored, junk refused', () => {
    expect(shipFromName('Halcón')).toBe('falcon');
    expect(shipFromName('LANZA')).toBe('lance');
    expect(shipFromName('trident')).toBe('trident');
    expect(shipFromName('nope')).toBeNull();
    expect(shipFromName('<script>')).toBeNull();
    expect(parseCommand('!nave cuervo')).toMatchObject({ command: 'ship', word: 'cuervo' });
    expect(parseCommand('!nave')).toMatchObject({ command: 'ship', arg: 'none', word: null });
    expect(parseCommand('!hangar')).toMatchObject({ command: 'hangar' });
  });

  it('a viewer picks a ship by chat; disabled ships fall back to the default', async () => {
    const { db } = await memoryDb('production');
    const u = viewer(db, 1).id;
    const say = (text: string, id: string) =>
      handleChatCommand(
        db,
        { messageId: id, chatter: chatter(1), command: parseCommand(text)!, sentAt: T0, at: T0 },
        tr,
      );
    expect(say('!nave', 'm0')).toBe('chat.shipMine:ships.falcon.name');
    expect(say('!nave martillo', 'm1')).toBe('chat.shipChosen:ships.hammer.name');
    expect(say('!nave martillo', 'm1')).toBeNull(); // same message id: once
    expect(say('!nave xyz', 'm2')).toBe('chat.shipUnknown');
    expect(shipsOf(db, [u]).get(u)).toBe('hammer');
    expect(getQpBalance(db, u)).toMatchObject({ giveawayQp: 0, loyaltyQp: 0 });

    setShipEnabled(db, 'hammer', false, 'owner', T0 + 1);
    expect(availableShips(db)).not.toContain('hammer');
    expect(shipsOf(db, [u]).get(u)).toBe(DEFAULT_SHIP);
    expect(say('!nave lanza', 'm3')).toBe('chat.shipChosen:ships.lance.name');
    expect(say('!nave martillo', 'm4')).toBe('chat.shipUnavailable:ships.hammer.name');
    expect(() => setShipEnabled(db, DEFAULT_SHIP, false, 'owner', T0 + 2)).toThrow(/default/);
    expect(say('!hangar', 'm5')).toBe('chat.hangar');

    const ov = hangarOverview(db);
    expect(ov.ships).toHaveLength(SHIP_IDS.length);
    expect(ov.ships.find((s) => s.id === 'lance')).toMatchObject({ pilots: 1, enabled: true });
    expect(shipsByLogin(db, ['pilot1', 'ghost'])).toEqual(
      new Map([
        ['pilot1', 'lance'],
        ['ghost', DEFAULT_SHIP],
      ]),
    );
    expect(chooseShip(db, u, 'lanza', T0 + 3)).toEqual({ status: 'same', ship: 'lance' });
  });

  it('DEMO helper only in DEMO', async () => {
    const demo = await memoryDb('demo');
    viewer(demo.db, 1);
    viewer(demo.db, 2);
    expect(demoRandomShips(demo.db, T0)).toBe(2);
    const prod = await memoryDb('production');
    expect(() => demoRandomShips(prod.db, T0)).toThrow();
  });

  it('race sessions keep only known ships of roster pilots (cosmetic; plan unchanged)', () => {
    const hub = new SessionHub();
    const participants = [
      { name: 'a', displayName: 'A', weight: 3 },
      { name: 'b', displayName: 'B', weight: 1 },
    ];
    hub.load(
      {
        participants,
        winnerName: 'b',
        seed: 7,
        durationMs: 90_000,
        ships: { a: 'manta', b: 'evil', c: 'wasp' },
      },
      { kind: 'demo', drawId: null, seasonName: null, prize: null, replay: false },
    );
    const input = hub.trustedSnapshot().input as { ships?: Record<string, string> };
    expect(input.ships).toEqual({ a: 'manta' });
  });
});

describe('QR-056 review H1–H3', () => {
  const participants = Array.from({ length: 80 }, (_, i) => ({
    name: `p${i}`,
    displayName: `P${i}`,
    weight: 1 + (i % 9),
  }));
  const base = { participants, winnerName: 'p17', seed: 4242, durationMs: 100_000 };
  const meta = {
    kind: 'demo' as const,
    drawId: null,
    seasonName: null,
    prize: null,
    replay: false,
  };

  it('H1: ship maps (none, all designs, invalid, foreign names) never change the plan or winner', () => {
    const reference = planRace(base);
    const maps: Array<Record<string, string> | undefined> = [
      undefined,
      {},
      Object.fromEntries(participants.map((p, i) => [p.name, SHIP_IDS[i % SHIP_IDS.length]!])),
      Object.fromEntries(participants.map((p) => [p.name, 'evil'])),
      { p17: 'mule', ghost: 'wasp' },
    ];
    for (const ships of maps) {
      const hub = new SessionHub();
      hub.load({ ...base, ships }, meta);
      const snap = hub.trustedSnapshot();
      expect(planRace(snap.input!)).toEqual(reference);
      expect(snap.input!.winnerName).toBe('p17');
    }
  });

  it('H1: choosing ships writes no balance or ticket', async () => {
    const { db } = await memoryDb('production');
    const u = viewer(db, 1).id;
    const count = (t: string) =>
      (db.$client.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c;
    const before = [count('quantum_transactions'), count('ticket_transactions')];
    for (const s of ['lanza', 'manta', 'mulo', 'halcon']) chooseShip(db, u, s, T0);
    expect([count('quantum_transactions'), count('ticket_transactions')]).toEqual(before);
    expect(getQpBalance(db, u)).toMatchObject({ giveawayQp: 0, loyaltyQp: 0 });
  });

  it('H2: roster filtering stays fast for 1000 pilots', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({
      name: `q${i}`,
      displayName: `Q${i}`,
      weight: 1,
    }));
    const ships = Object.fromEntries(many.map((p, i) => [p.name, SHIP_IDS[i % 8]!]));
    const hub = new SessionHub();
    const t0 = performance.now();
    hub.load({ participants: many, winnerName: 'q5', seed: 1, durationMs: 100_000, ships }, meta);
    expect(performance.now() - t0).toBeLessThan(2_000);
    expect(Object.keys((hub.trustedSnapshot().input as { ships: object }).ships)).toHaveLength(
      1000,
    );
  });

  it('H3: stored choices vs ships actually flown', async () => {
    const { db } = await memoryDb('production');
    const a = viewer(db, 1).id;
    const b = viewer(db, 2).id;
    chooseShip(db, a, 'martillo', T0);
    chooseShip(db, b, 'martillo', T0);
    setShipEnabled(db, 'hammer', false, 'owner', T0 + 1);
    const ov = hangarOverview(db);
    expect(ov.ships.find((s) => s.id === 'hammer')).toMatchObject({ pilots: 2, flying: 0 });
    expect(ov.ships.find((s) => s.id === DEFAULT_SHIP)).toMatchObject({ pilots: 0, flying: 2 });
  });
});
