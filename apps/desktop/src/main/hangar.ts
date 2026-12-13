/**
 * QR-056 — Ship Hangar: which original ships are available, who flies which,
 * and the viewers' choice (`!nave <nombre>`). Cosmetic only: nothing here
 * reads or writes a balance, a ticket or a draw.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import {
  type Db,
  assertDemo,
  getSetting,
  setSetting,
  shipPreferences,
  users,
  writeAudit,
} from '@quantum-race/database';
import {
  DEFAULT_SHIP,
  DomainError,
  SHIP_IDS,
  type ShipId,
  isShipId,
  shipFromName,
} from '@quantum-race/shared';

const KEY = 'hangar_v1';

/** Ships the owner switched off (never the default one). */
function disabled(db: Db): Set<ShipId> {
  const v = getSetting<{ disabled?: unknown }>(db, KEY);
  const list = Array.isArray(v?.disabled) ? v.disabled.filter(isShipId) : [];
  return new Set(list.filter((s) => s !== DEFAULT_SHIP));
}

export function availableShips(db: Db): ShipId[] {
  const off = disabled(db);
  return SHIP_IDS.filter((s) => !off.has(s));
}

/** Owner: make a ship available or not (audited). The default ship stays on. */
export function setShipEnabled(db: Db, ship: ShipId, enabled: boolean, actor: string, at: number) {
  if (!isShipId(ship)) throw new DomainError('INVALID_ARGUMENT', 'unknown ship');
  if (ship === DEFAULT_SHIP && !enabled) {
    throw new DomainError('INVALID_ARGUMENT', 'the default ship is always available');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const off = disabled(t);
    if (enabled) off.delete(ship);
    else off.add(ship);
    setSetting(t, KEY, { disabled: [...off] }, at);
    writeAudit(t, {
      action: 'hangar.ship_toggled',
      actor,
      targetType: 'ship',
      targetId: ship,
      payload: { enabled },
      at,
    });
    return availableShips(t);
  });
}

/**
 * The ship a viewer flies: their choice if that ship is still available,
 * else the default one.
 */
export function shipsOf(db: Db, userIds: readonly number[]): Map<number, ShipId> {
  const out = new Map<number, ShipId>();
  if (userIds.length === 0) return out;
  const on = new Set(availableShips(db));
  for (let i = 0; i < userIds.length; i += 500) {
    for (const r of db
      .select({ userId: shipPreferences.userId, ship: shipPreferences.shipId })
      .from(shipPreferences)
      .where(inArray(shipPreferences.userId, userIds.slice(i, i + 500) as number[]))
      .all()) {
      if (isShipId(r.ship) && on.has(r.ship)) out.set(r.userId, r.ship);
    }
  }
  for (const u of userIds) if (!out.has(u)) out.set(u, DEFAULT_SHIP);
  return out;
}

/** Ships by Twitch login (the race roster's identity). */
export function shipsByLogin(db: Db, logins: readonly string[]): Map<string, ShipId> {
  const out = new Map<string, ShipId>();
  if (logins.length === 0) return out;
  const rows: Array<{ id: number; login: string }> = [];
  for (let i = 0; i < logins.length; i += 500) {
    rows.push(
      ...db
        .select({ id: users.id, login: users.login })
        .from(users)
        .where(inArray(users.login, logins.slice(i, i + 500) as string[]))
        .all(),
    );
  }
  const byUser = shipsOf(
    db,
    rows.map((r) => r.id),
  );
  for (const r of rows) out.set(r.login, byUser.get(r.id) ?? DEFAULT_SHIP);
  for (const l of logins) if (!out.has(l)) out.set(l, DEFAULT_SHIP);
  return out;
}

export type ChooseResult =
  | { status: 'chosen'; ship: ShipId }
  | { status: 'same'; ship: ShipId }
  | { status: 'unknown' }
  | { status: 'unavailable'; ship: ShipId };

/** A viewer picks a ship by chat name (`!nave lanza`). Idempotent. */
export function chooseShip(db: Db, userId: number, word: string, at: number): ChooseResult {
  const ship = shipFromName(word);
  if (!ship) return { status: 'unknown' };
  if (!availableShips(db).includes(ship)) return { status: 'unavailable', ship };
  const prev = db
    .select({ ship: shipPreferences.shipId })
    .from(shipPreferences)
    .where(eq(shipPreferences.userId, userId))
    .get();
  if (prev?.ship === ship) return { status: 'same', ship };
  db.insert(shipPreferences)
    .values({ userId, shipId: ship, updatedAt: Math.trunc(at) })
    .onConflictDoUpdate({
      target: shipPreferences.userId,
      set: { shipId: ship, updatedAt: Math.trunc(at) },
    })
    .run();
  return { status: 'chosen', ship };
}

export interface HangarOverview {
  /**
   * Review H3: `pilots` = viewers whose STORED choice is this ship; `flying` =
   * viewers who actually fly it now (a disabled choice flies the default ship;
   * viewers who never chose are not counted).
   */
  ships: Array<{
    id: ShipId;
    enabled: boolean;
    pilots: number;
    flying: number;
    isDefault: boolean;
  }>;
  /** Viewers who chose a ship (the rest fly the default one). */
  chosen: number;
}

export function hangarOverview(db: Db): HangarOverview {
  const on = new Set(availableShips(db));
  const counts = new Map<string, number>(
    db
      .select({ ship: shipPreferences.shipId, n: sql<number>`count(*)` })
      .from(shipPreferences)
      .groupBy(shipPreferences.shipId)
      .all()
      .map((r) => [r.ship, Number(r.n)]),
  );
  const fallback = SHIP_IDS.filter((id) => !on.has(id)).reduce(
    (sum, id) => sum + (counts.get(id) ?? 0),
    0,
  );
  return {
    ships: SHIP_IDS.map((id) => ({
      id,
      enabled: on.has(id),
      pilots: counts.get(id) ?? 0,
      flying: !on.has(id) ? 0 : (counts.get(id) ?? 0) + (id === DEFAULT_SHIP ? fallback : 0),
      isDefault: id === DEFAULT_SHIP,
    })),
    chosen: [...counts.values()].reduce((a, b) => a + b, 0),
  };
}

/** DEMO only: every viewer picks a random available ship (to see the hangar in use). */
export function demoRandomShips(db: Db, at: number): number {
  assertDemo(db);
  const on = availableShips(db);
  const ids = db.select({ id: users.id }).from(users).all();
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    ids.forEach((u, i) => {
      const ship = on[(u.id * 7 + i * 3) % on.length]!;
      t.insert(shipPreferences)
        .values({ userId: u.id, shipId: ship, updatedAt: Math.trunc(at) })
        .onConflictDoUpdate({
          target: shipPreferences.userId,
          set: { shipId: ship, updatedAt: Math.trunc(at) },
        })
        .run();
    });
  });
  return ids.length;
}

/** Keep stable user ids private and freeze only the cosmetic mapping for the race. */
export function raceShips(db: Db, participants: readonly { userId: number; name: string }[]) {
  const ships = shipsOf(
    db,
    participants.map((p) => p.userId),
  );
  return Object.fromEntries(participants.map((p) => [p.name, ships.get(p.userId) ?? DEFAULT_SHIP]));
}
