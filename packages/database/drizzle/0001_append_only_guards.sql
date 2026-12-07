-- Append-only ledgers and lock guards enforced at the database level, so even a
-- buggy service or a manual SQL session cannot silently rewrite history.
CREATE TRIGGER `quantum_tx_no_update` BEFORE UPDATE ON `quantum_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quantum_transactions cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `quantum_tx_no_delete` BEFORE DELETE ON `quantum_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quantum_transactions cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_tx_no_update` BEFORE UPDATE ON `ticket_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ticket_transactions cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_tx_no_delete` BEFORE DELETE ON `ticket_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ticket_transactions cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_logs_no_update` BEFORE UPDATE ON `audit_logs`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: audit_logs cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_logs_no_delete` BEFORE DELETE ON `audit_logs`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: audit_logs cannot be deleted'); END;
--> statement-breakpoint
-- Tickets can only be created or changed while their season is OPEN.
CREATE TRIGGER `ticket_tx_season_open` BEFORE INSERT ON `ticket_transactions`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: tickets can only change while the season is OPEN'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_season_open_upd` BEFORE UPDATE ON `ticket_balances`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: ticket balances are frozen'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_season_open_ins` BEFORE INSERT ON `ticket_balances`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: ticket balances are frozen'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_no_delete` BEFORE DELETE ON `ticket_balances`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ticket_balances rows cannot be deleted'); END;
--> statement-breakpoint
-- Only one season may be OPEN at a time.
CREATE UNIQUE INDEX `giveaway_seasons_single_open` ON `giveaway_seasons` (`state`) WHERE `state` = 'OPEN';
