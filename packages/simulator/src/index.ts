/**
 * Demo / development simulator (spec §31). Every entry point calls `assertDemo`,
 * so it can never write into a production database.
 */
import { createPrng, type Prng, type SubTier, type EconomyConfig } from '@quantum-race/shared';
import { type Db, assertDemo, getActiveConfig } from '@quantum-race/database';
import {
  upsertViewer,
  awardPresence,
  awardGiftSubscriptions,
  onSubscription,
  recordQp,
} from '@quantum-race/quantum-economy';
import {
  createSeason,
  getOpenSeason,
  monthlySeasonWindow,
  openSeasonWithCarryOver,
  redeemTickets,
  awardQuizPodium,
} from '@quantum-race/ticket-engine';

const NAME_PARTS = [
  'Star',
  'Nova',
  'Quantum',
  'Void',
  'Solar',
  'Nebula',
  'Comet',
  'Astro',
  'Orbit',
  'Pulsar',
  'Drake',
  'Aegis',
  'Vanguard',
  'Hornet',
  'Cutlass',
  'Gladius',
  'Ranger',
  'Pilot',
  'Rider',
  'Hunter',
] as const;

/**
 * DEMO ONLY: a synthetic pilot list (no database writes) for race previews.
 * Same naming and ticket distributions as {@link seedDemoFleet}; always includes
 * one pilot with exactly one ticket.
 */
export function demoPilots(
  seed: number,
  size: number,
  distribution: TicketDistribution = 'realistic',
): Array<{ name: string; displayName: string; weight: number }> {
  const prng = createPrng(seed);
  const used = new Set<string>();
  const out: Array<{ name: string; displayName: string; weight: number }> = [];
  for (let i = 0; i < size; i++) {
    let display = demoLogin(prng, i);
    while (used.has(display.toLowerCase())) display = demoLogin(prng, i);
    used.add(display.toLowerCase());
    out.push({
      name: display.toLowerCase(),
      displayName: display,
      weight: ticketTarget(prng, distribution, i),
    });
  }
  return out;
}

export const DEMO_FLEET_SIZES = [10, 50, 100, 500, 1000] as const;

export type TicketDistribution = 'equal' | 'realistic' | 'whale';

export interface SeedOptions {
  size: number;
  distribution: TicketDistribution;
  seed: number;
  at: number;
}

function demoLogin(prng: Prng, i: number): string {
  return `${prng.pick(NAME_PARTS)}${prng.pick(NAME_PARTS)}${i}`.slice(0, 25);
}

function ticketTarget(prng: Prng, d: TicketDistribution, i: number): number {
  if (i === 0) return 1; // spec §31: at least one participant with exactly one ticket
  switch (d) {
    case 'equal':
      return 5;
    case 'whale':
      return i === 1 ? 500 : prng.int(1, 8);
    case 'realistic': {
      // Long-tail: most viewers hold a few tickets, a handful hold many.
      const r = prng.next();
      if (r < 0.55) return prng.int(1, 3);
      if (r < 0.85) return prng.int(4, 12);
      if (r < 0.97) return prng.int(13, 40);
      return prng.int(41, 120);
    }
  }
}

function ensureOpenSeason(db: Db, config: EconomyConfig, at: number): number {
  const open = getOpenSeason(db);
  if (open) return open.id;
  const draft = db.$client
    .prepare("SELECT id FROM giveaway_seasons WHERE state = 'DRAFT' ORDER BY id DESC LIMIT 1")
    .get() as { id: number } | undefined;
  if (draft) {
    openSeasonWithCarryOver(db, draft.id, 'simulator', at);
    return draft.id;
  }
  const w = monthlySeasonWindow(at, config.timezone);
  const s = createSeason(db, {
    name: `DEMO ${w.year}-${String(w.month).padStart(2, '0')}`,
    opensAt: w.opensAt,
    closesAt: w.closesAt,
    drawAt: w.drawAt,
    timezone: config.timezone,
    prizeSummary: 'DEMO PRIZE — Aurora starter pack (simulated)',
    actor: 'simulator',
    at,
  });
  openSeasonWithCarryOver(db, s.id, 'simulator', at);
  return s.id;
}

/** Populate a demo fleet with viewers, QP and redeemed tickets. */
export function seedDemoFleet(db: Db, opts: SeedOptions) {
  assertDemo(db);
  const config = getActiveConfig(db, opts.at);
  const prng = createPrng(opts.seed);
  const seasonId = ensureOpenSeason(db, config, opts.at);
  const rate = config.tickets.giveawayQpPerTicket;

  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    let tickets = 0;
    for (let i = 0; i < opts.size; i++) {
      const id = String(9_000_000 + opts.seed * 10_000 + i);
      // On Twitch the display name is the login with optional capitalisation,
      // so the demo derives both from one generated name.
      const name = demoLogin(prng, i);
      const v = upsertViewer(
        t,
        {
          twitchUserId: id,
          login: name.toLowerCase(),
          displayName: name,
          isFollower: prng.next() < 0.7,
        },
        opts.at,
      );
      const sub = prng.next();
      if (sub < 0.25) {
        const tier: SubTier = sub < 0.2 ? 'tier1' : sub < 0.24 ? 'tier2' : 'tier3';
        onSubscription(t, config, {
          eventId: `demo-sub-${id}-${opts.seed}`,
          userId: v.id,
          tier,
          isGift: prng.next() < 0.3,
          at: opts.at,
        });
      }
      const target = ticketTarget(prng, opts.distribution, i);
      const leftover = prng.int(0, rate - 1);
      recordQp(t, {
        eventId: `demo-seed-${id}-${opts.seed}`,
        userId: v.id,
        kind: 'giveaway',
        amount: target * rate + leftover,
        source: 'demo',
        ruleVersion: config.version,
        actor: 'simulator',
        at: opts.at,
      });
      redeemTickets(t, config, {
        eventId: `demo-redeem-${id}-${opts.seed}`,
        userId: v.id,
        seasonId,
        count: target,
        actor: 'simulator',
        at: opts.at,
      });
      tickets += target;
    }
    return { seasonId, viewers: opts.size, tickets };
  });
}

export interface TickResult {
  presenceAwards: number;
  subs: number;
  gifts: number;
  redemptions: number;
  quiz: boolean;
}

/** One simulated "live minute batch": presence, occasional subs, gifts, redemptions, quiz. */
export function simulateTick(db: Db, seed: number, at: number): TickResult {
  assertDemo(db);
  const config = getActiveConfig(db, at);
  const prng = createPrng(seed);
  const seasonId = ensureOpenSeason(db, config, at);
  const viewers = db.$client
    .prepare('SELECT id FROM users WHERE anonymized_at IS NULL ORDER BY id')
    .all() as Array<{
    id: number;
  }>;
  const res: TickResult = { presenceAwards: 0, subs: 0, gifts: 0, redemptions: 0, quiz: false };
  if (viewers.length === 0) return res;

  const interval = config.presence.intervalMinutes * 60_000;
  for (const v of viewers) {
    if (prng.next() < 0.6) {
      const r = awardPresence(db, config, {
        eventId: `demo-presence-${v.id}-${at}`,
        userId: v.id,
        startedAt: at - interval,
        endedAt: at,
        method: 'demo',
      });
      if (r.status === 'applied') res.presenceAwards++;
    }
  }
  if (prng.next() < 0.5) {
    const v = prng.pick(viewers);
    onSubscription(db, config, {
      eventId: `demo-sub-${seed}`,
      userId: v.id,
      tier: prng.pick(['tier1', 'tier1', 'tier2', 'tier3'] as const),
      isGift: false,
      at,
    });
    res.subs++;
  }
  if (prng.next() < 0.35) {
    const anonymous = prng.next() < 0.15;
    awardGiftSubscriptions(db, config, {
      eventId: `demo-gift-${seed}`,
      gifterUserId: anonymous ? null : prng.pick(viewers).id,
      isAnonymous: anonymous,
      tier: 'tier1',
      quantity: prng.pick([1, 1, 5, 5, 10, 20, 50, 100]),
      at,
    });
    res.gifts++;
  }
  for (let k = 0; k < 3; k++) {
    const v = prng.pick(viewers);
    try {
      redeemTickets(db, config, {
        eventId: `demo-cmd-${seed}-${k}`,
        userId: v.id,
        seasonId,
        count: 1,
        actor: 'simulator',
        at,
      });
      res.redemptions++;
    } catch {
      /* not enough QP — expected in a simulation */
    }
  }
  if (prng.next() < 0.1 && viewers.length >= 3) {
    const shuffled = [...viewers].sort(() => prng.next() - 0.5).slice(0, 3);
    awardQuizPodium(db, config, {
      eventId: `demo-quiz-evt-${seed}`,
      quizId: `demo-quiz-${seed}`,
      seasonId,
      completedAt: at,
      results: shuffled.map((v, i) => ({ userId: v.id, position: i + 1, score: 1000 - i * 100 })),
      at,
    });
    res.quiz = true;
  }
  return res;
}
