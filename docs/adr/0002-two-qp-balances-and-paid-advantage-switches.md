# ADR-0002: Two QP balances and owner-controlled paid-advantage switches

- Status: Accepted (2026-12-01, owner decision + claude)

## Context

The spec (§10) requires that subscriptions, gifts, Bits and donations must not automatically raise real-prize odds, and that free entry is the production default. On 2026-12-01 the owner decided that **loyalty QP (which includes sub/gift bonuses) should also be usable to buy extra tickets**, and that **subscribers get a shield (extra life) in the QUIZ!**, whose podium awards tickets. Both make payments raise prize odds. In Spain, promotional random draws are exempt from gambling authorization only when participation is free and without surcharge (Ley 13/2011 and the promotional-draw rules).

## Decision

1. Two ledgers per viewer: **giveaway QP** (free presence, flat rate for everybody) and **loyalty QP** (tiered presence rate + subscription and gift bonuses).
2. Tickets are bought with giveaway QP first. If and only if `tickets.loyaltyBonus.enabled`, the remainder can be paid with loyalty QP at its own rate and within `maxBonusTicketsPerSeason`.
3. `quiz.subscriberShieldEnabled` controls the shield.
4. Both switches default to **false**. Turning either ON requires `acknowledgePaidAdvantage = true` from the owner in the UI; every rule change creates a new rule version and an audit entry that records the toggles.
5. Tickets bought with loyalty QP are tagged (`redeem_loyalty_qp`, `loyalty_bonus_tickets`) so reports and verification files can disclose them.

## Consequences

- The owner can follow their decision without a code change, and the legal/platform responsibility is explicit and auditable.
- Official rules shown to viewers must disclose whether the bonus/shield is active for a season (Phase 3 rules template).
