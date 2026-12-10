import { eq, sql } from 'drizzle-orm';
import { DomainError, type SubTier, type ViewerCategory } from '@quantum-race/shared';
import { type Db, users, subscriptionStatus } from '@quantum-race/database';

export interface ViewerInput {
  twitchUserId: string;
  login: string;
  displayName: string;
  isFollower?: boolean;
}

const TWITCH_ID = /^[0-9]{1,20}$/;
const LOGIN = /^[a-zA-Z0-9_]{1,25}$/;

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
    // Do not repopulate a profile deliberately pseudonymised by the owner.
    if (existing.anonymizedAt !== null) return existing;
    // A late, older event never overwrites newer names (review E2).
    if (existing.updatedAt > at) return existing;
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
  // Event-time ordering (QR-036 review E2): an OLDER event delivered late
  // (e.g. a subscription end after a newer subscribe) never overwrites newer state.
  db.insert(subscriptionStatus)
    .values({ userId, tier, isGift, updatedAt: at })
    .onConflictDoUpdate({
      target: subscriptionStatus.userId,
      set: { tier, isGift, updatedAt: at },
      setWhere: sql`${subscriptionStatus.updatedAt} <= ${at}`,
    })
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
