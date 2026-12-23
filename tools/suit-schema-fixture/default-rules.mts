// Prints the v1 default reward rules with permanent unified QP (QR-064),
// the rules SUIT seeds into a database that has none (ADR-0023 §4).
// Usage: pnpm exec tsx tools/suit-schema-fixture/default-rules.mts > crates/suit-economy/src/default_rules.json
import { DEFAULT_ECONOMY_CONFIG, economyConfigSchema } from '@quantum-race/shared';

const rules = economyConfigSchema.parse({
  ...DEFAULT_ECONOMY_CONFIG,
  tickets: {
    ...DEFAULT_ECONOMY_CONFIG.tickets,
    unifiedQp: true,
    loyaltyBonus: { ...DEFAULT_ECONOMY_CONFIG.tickets.loyaltyBonus, enabled: false },
  },
});
process.stdout.write(JSON.stringify(rules) + '\n');
