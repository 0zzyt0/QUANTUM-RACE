-- QR-022 / QR-023 / QR-024 integrity guards (review findings on PR #1).
-- Every rule here is also enforced in the TypeScript services; the triggers make
-- sure a bug or a manual SQL session cannot bypass them silently.

-- QR-023: make pre-existing duplicate aliases unique (oldest row keeps its alias,
-- the others get their row id appended) BEFORE aliases become immutable and unique.
UPDATE `users` SET `alias` = `alias` || '-' || `id`
WHERE `id` NOT IN (SELECT MIN(`id`) FROM `users` GROUP BY `alias`);
--> statement-breakpoint
CREATE TRIGGER `users_alias_immutable` BEFORE UPDATE OF `alias` ON `users`
WHEN NEW.`alias` IS NOT OLD.`alias`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: a public alias can never change'); END;
--> statement-breakpoint
CREATE TRIGGER `users_twitch_id_immutable` BEFORE UPDATE OF `twitch_user_id` ON `users`
WHEN NEW.`twitch_user_id` IS NOT OLD.`twitch_user_id`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: twitch_user_id can never change'); END;
--> statement-breakpoint

-- QR-022: ticket balance rows can never move to another user or season, and both
-- the OLD and the NEW season must be OPEN for any change.
DROP TRIGGER `ticket_bal_season_open_upd`;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_identity_immutable` BEFORE UPDATE OF `user_id`, `season_id` ON `ticket_balances`
WHEN NEW.`user_id` IS NOT OLD.`user_id` OR NEW.`season_id` IS NOT OLD.`season_id`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: ticket balance identity can never change'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_season_open_upd` BEFORE UPDATE ON `ticket_balances`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = OLD.`season_id`) IS NOT 'OPEN'
  OR (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: ticket balances are frozen'); END;
--> statement-breakpoint

-- QR-022: season state machine enforced in the database (no reopening, no skipping).
CREATE TRIGGER `season_state_transitions` BEFORE UPDATE OF `state` ON `giveaway_seasons`
WHEN NEW.`state` IS NOT OLD.`state` AND (OLD.`state` || '>' || NEW.`state`) NOT IN (
  'DRAFT>OPEN', 'DRAFT>CANCELLED',
  'OPEN>ENTRIES_LOCKED', 'OPEN>CANCELLED',
  'ENTRIES_LOCKED>DRAW_COMMITTED', 'ENTRIES_LOCKED>CANCELLED',
  'DRAW_COMMITTED>DRAW_FINALIZED', 'DRAW_COMMITTED>CANCELLED',
  'DRAW_FINALIZED>RACING', 'RACING>WINNER_REVEALED',
  'WINNER_REVEALED>PRIZE_PENDING', 'PRIZE_PENDING>COMPLETED')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: forbidden season transition'); END;
--> statement-breakpoint
CREATE TRIGGER `season_window_frozen` BEFORE UPDATE OF `id`, `opens_at`, `closes_at`, `draw_at`, `timezone` ON `giveaway_seasons`
WHEN OLD.`state` NOT IN ('DRAFT', 'OPEN')
  AND (NEW.`id` IS NOT OLD.`id` OR NEW.`opens_at` IS NOT OLD.`opens_at` OR NEW.`closes_at` IS NOT OLD.`closes_at`
       OR NEW.`draw_at` IS NOT OLD.`draw_at` OR NEW.`timezone` IS NOT OLD.`timezone`)
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: season window is frozen'); END;
--> statement-breakpoint
CREATE TRIGGER `season_no_delete` BEFORE DELETE ON `giveaway_seasons`
WHEN OLD.`state` IS NOT 'DRAFT'
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: only DRAFT seasons can be deleted'); END;
--> statement-breakpoint

-- QR-024: every stored amount stays inside the exact JavaScript integer range
-- (|n| <= 2^53 - 1), so no value can ever be read back with lost precision.
CREATE TRIGGER `quantum_tx_amount_range` BEFORE INSERT ON `quantum_transactions`
WHEN typeof(NEW.`amount`) IS NOT 'integer' OR abs(NEW.`amount`) > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: amount outside the exact integer range'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_tx_amount_range` BEFORE INSERT ON `ticket_transactions`
WHEN typeof(NEW.`amount`) IS NOT 'integer' OR abs(NEW.`amount`) > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: amount outside the exact integer range'); END;
--> statement-breakpoint
CREATE TRIGGER `quantum_bal_range_ins` BEFORE INSERT ON `quantum_balances`
WHEN NEW.`giveaway_qp` > 9007199254740991 OR NEW.`loyalty_qp` > 9007199254740991
  OR NEW.`lifetime_giveaway_qp` > 9007199254740991 OR NEW.`lifetime_loyalty_qp` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: balance outside the exact integer range'); END;
--> statement-breakpoint
CREATE TRIGGER `quantum_bal_range_upd` BEFORE UPDATE ON `quantum_balances`
WHEN NEW.`giveaway_qp` > 9007199254740991 OR NEW.`loyalty_qp` > 9007199254740991
  OR NEW.`lifetime_giveaway_qp` > 9007199254740991 OR NEW.`lifetime_loyalty_qp` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: balance outside the exact integer range'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_range_ins` BEFORE INSERT ON `ticket_balances`
WHEN NEW.`tickets` > 9007199254740991 OR NEW.`loyalty_bonus_tickets` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ticket balance outside the exact integer range'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_range_upd` BEFORE UPDATE ON `ticket_balances`
WHEN NEW.`tickets` > 9007199254740991 OR NEW.`loyalty_bonus_tickets` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ticket balance outside the exact integer range'); END;
