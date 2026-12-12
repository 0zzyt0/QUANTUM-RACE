import { z } from 'zod';

const nonNegInt = z.number().int().nonnegative();
const posInt = z.number().int().positive();
/** Multipliers are stored as integer basis points (10000 = x1.0) to avoid float errors. */
const basisPoints = z.number().int().min(0).max(1_000_000);

export const giftPackageSchema = z.object({
  /** Minimum number of gifted subs for this package tier to apply. */
  size: posInt,
  multiplierBp: basisPoints,
});

export const economyConfigSchema = z.object({
  /** Bumped every time the owner saves new rules; stored on every transaction. */
  version: posInt,

  presence: z.object({
    /** Minutes between presence reward ticks. */
    intervalMinutes: posInt,
    /** FREE giveaway-eligible QP per minute — identical for every viewer. */
    giveawayQpPerMinute: nonNegInt,
    /** Loyalty QP per minute by category (subscription multipliers live here only). */
    loyaltyQpPerMinute: z.object({
      regular: nonNegInt,
      follower: nonNegInt,
      tier1: nonNegInt,
      tier2: nonNegInt,
      tier3: nonNegInt,
    }),
    /** Daily caps (local day in `timezone`). null = no cap. */
    dailyGiveawayQpCap: nonNegInt.nullable(),
    dailyLoyaltyQpCap: nonNegInt.nullable(),
  }),

  subscriptions: z.object({
    /** One-off LOYALTY bonus when a viewer subscribes or resubscribes (not for received gifts). */
    eventBonusQp: z.object({ tier1: nonNegInt, tier2: nonNegInt, tier3: nonNegInt }),
  }),

  giftSubscriptions: z.object({
    /** LOYALTY QP per gifted sub before the package multiplier. */
    baseQpPerGift: nonNegInt,
    /**
     * Package tiers. A gift of N subs uses the largest tier whose `size` <= N
     * (documented handling of non-standard quantities, e.g. 7 subs → x5 tier).
     */
    packages: z.array(giftPackageSchema).min(1),
  }),

  tickets: z.object({
    giveawayQpPerTicket: posInt,
    /** QR-064: both historical QP buckets fund the same ticket price. */
    unifiedQp: z.boolean().optional(),
    /** Max tickets per viewer per season from ALL sources. null = unlimited. */
    maxTicketsPerSeason: posInt.nullable(),
    /**
     * Owner decision (2026-12-01): loyalty QP may buy EXTRA tickets.
     * Disabled by default because it lets payments raise real-prize odds — the owner
     * must enable it explicitly after reviewing legal/platform compliance (spec §10).
     */
    loyaltyBonus: z.object({
      enabled: z.boolean(),
      loyaltyQpPerTicket: posInt,
      maxBonusTicketsPerSeason: nonNegInt,
    }),
  }),

  quiz: z.object({
    podiumTickets: z.object({ first: nonNegInt, second: nonNegInt, third: nonNegInt }),
    /** Owner decision: subscribers get one extra life. Same compliance caveat as above. */
    subscriberShieldEnabled: z.boolean(),
  }),

  timezone: z.string().min(1),
});

export type EconomyConfig = z.infer<typeof economyConfigSchema>;
export type GiftPackage = z.infer<typeof giftPackageSchema>;

export const DEFAULT_ECONOMY_CONFIG: EconomyConfig = {
  version: 1,
  presence: {
    intervalMinutes: 5,
    giveawayQpPerMinute: 10,
    loyaltyQpPerMinute: { regular: 10, follower: 10, tier1: 15, tier2: 20, tier3: 30 },
    dailyGiveawayQpCap: null,
    dailyLoyaltyQpCap: null,
  },
  subscriptions: {
    eventBonusQp: { tier1: 500, tier2: 1000, tier3: 2500 },
  },
  giftSubscriptions: {
    baseQpPerGift: 200,
    packages: [
      { size: 1, multiplierBp: 10_000 },
      { size: 5, multiplierBp: 12_000 },
      { size: 10, multiplierBp: 13_000 },
      { size: 20, multiplierBp: 15_000 },
      { size: 50, multiplierBp: 18_000 },
      { size: 100, multiplierBp: 20_000 },
    ],
  },
  tickets: {
    giveawayQpPerTicket: 1000,
    maxTicketsPerSeason: null,
    loyaltyBonus: { enabled: false, loyaltyQpPerTicket: 2000, maxBonusTicketsPerSeason: 10 },
  },
  quiz: {
    podiumTickets: { first: 6, second: 4, third: 2 },
    subscriberShieldEnabled: false,
  },
  timezone: 'Europe/Madrid',
};

export function parseEconomyConfig(input: unknown): EconomyConfig {
  return economyConfigSchema.parse(input);
}
