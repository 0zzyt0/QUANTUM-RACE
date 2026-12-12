ALTER TABLE `prize_claims` ADD `turn_started_at` integer;--> statement-breakpoint
ALTER TABLE `prize_operations` ADD `intent_sha256` text;--> statement-breakpoint
CREATE TRIGGER `prize_claims_change_needs_revision` BEFORE UPDATE ON `prize_claims`
WHEN NEW.`revision` = OLD.`revision` AND (
  NEW.`status` IS NOT OLD.`status` OR NEW.`current_rank` IS NOT OLD.`current_rank` OR
  NEW.`contacted_at` IS NOT OLD.`contacted_at` OR NEW.`closed_at` IS NOT OLD.`closed_at` OR
  NEW.`note` IS NOT OLD.`note` OR NEW.`turn_started_at` IS NOT OLD.`turn_started_at`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: every prize claim change must advance its revision'); END;
