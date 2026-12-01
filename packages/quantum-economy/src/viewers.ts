import { eq } from 'drizzle-orm';
import { DomainError, pilotAlias, type SubTier, type ViewerCategory } from '@quantum-race/shared';
import { type Db, users, subscriptionStatus, getSetting, setSetting } from '@quantum-race/database';
import { randomBytes } from 'node:crypto';

export interface ViewerInput {
  twitchUserId: string;
  login: string;
  displayName: string;
  isFollower?: boolean;
}

const TWITCH_ID = /^[0-9]{1,20}$/;
const LOGIN = /^[a-zA-Z0-9_]{1,25}$/;

function aliasSalt(db: Db, at: number): string {
  const existing = getSetting<string>(db, 'alias_salt');
  if (existing) return existing;
  const salt = randomBytes(16).toString('hex');
  setSetting(db, 'alias_salt', salt, at);
  return salt;
}

const MAX_ALIAS_ATTEMPTS = 32;

/**
 * Allocate a UNIQUE public alias (QR-023): deterministic candidates per viewer,
 * first one not already taken wins. The UNIQUE index is the final guard.
 */
export function allocateAlias(db: Db, twitchUserId: string, salt: string): string {
  for (let attempt = 0; attempt < MAX_ALIAS_ATTEMPTS; attempt++) {
    const candidate = pilotAlias(twitchUserId, salt, attempt);
    const taken = db.select({ id: users.id }).from(users).where(eq(users.alias, candidate)).get();
    if (!taken) return candidate;
  }
  throw new DomainError('INTEGRITY_ERROR', 'could not allocate a unique alias');
}

/** Create or update a viewer keyed by the permanent Twitch user id. */
export function upsertViewer(db: Db, input: ViewerInput, at: number) {
  if (!TWITCH_ID.test(input.twitchUserId)) {
    throw new DomainError('INVALID_ARGUMENT', 'twitchUserId must be numeric');
  }
  if (!LOGIN.test(input.login)) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid Twitch login');
  }
  // Display names are untrusted input: strip control characters and bound the length.
  const displayName = input.displayName.replace(/\p{Cc}/gu, '').slice(0, 64) || input.login;

  const existing = db.select().from(users).where(eq(users.twitchUserId, input.twitchUserId)).get();
  if (existing) {
    db.update(users)
      .set({
        login: input.login.toLowerCase(),
        displayName,
        isFollower: input.isFollower ?? existing.isFollower,
        updatedAt: at,
      })
      .where(eq(users.id, existing.id))
      .run();
    return { ...existing, login: input.login.toLowerCase(), displayName };
  }
  return db
    .insert(users)
    .values({
      twitchUserId: input.twitchUserId,
      login: input.login.toLowerCase(),
      displayName,
      // The alias is assigned once and is immutable afterwards (DB trigger).
      alias: allocateAlias(db, input.twitchUserId, aliasSalt(db, at)),
      isFollower: input.isFollower ?? false,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
}

export function setSubscription(
  db: Db,
  userId: number,
  tier: SubTier | null,
  isGift: boolean,
  at: number,
): void {
  db.insert(subscriptionStatus)
    .values({ userId, tier, isGift, updatedAt: at })
    .onConflictDoUpdate({ target: subscriptionStatus.userId, set: { tier, isGift, updatedAt: at } })
    .run();
}

/** Loyalty category used for the per-minute loyalty rate. */
export function viewerCategory(db: Db, userId: number): ViewerCategory {
  const sub = db
    .select()
    .from(subscriptionStatus)
    .where(eq(subscriptionStatus.userId, userId))
    .get();
  if (sub?.tier === 'tier1' || sub?.tier === 'tier2' || sub?.tier === 'tier3') return sub.tier;
  const u = db.select({ f: users.isFollower }).from(users).where(eq(users.id, userId)).get();
  return u?.f ? 'follower' : 'regular';
}
