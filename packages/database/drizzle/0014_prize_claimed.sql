ALTER TABLE `prize_claims` ADD `claimed_at` integer;--> statement-breakpoint
DROP TRIGGER `prize_claims_status_flow`;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_status_flow` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN NEW.`status` IS NOT OLD.`status` AND (OLD.`status` || '>' || NEW.`status`) NOT IN (
  'pending>contacted', 'pending>claimed', 'pending>delivered', 'pending>forfeited',
  'contacted>claimed', 'contacted>delivered', 'contacted>forfeited', 'contacted>pending',
  'claimed>delivered', 'claimed>forfeited', 'claimed>pending')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: forbidden prize claim transition'); END;
--> statement-breakpoint
DROP TRIGGER `prize_claims_pending_needs_turn`;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_pending_needs_turn` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN OLD.`status` IN ('contacted', 'claimed') AND NEW.`status` = 'pending'
  AND NEW.`current_rank` IS NOT OLD.`current_rank` + 1
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: back to pending only for the next candidate'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_claimed_coherent` BEFORE UPDATE ON `prize_claims`
WHEN (NEW.`status` = 'claimed' AND NEW.`claimed_at` IS NULL)
  OR (NEW.`status` = 'pending' AND NEW.`claimed_at` IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent prize claim acceptance'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_turn_start_with_turn` BEFORE UPDATE OF `turn_started_at` ON `prize_claims`
WHEN NEW.`turn_started_at` IS NOT OLD.`turn_started_at` AND NEW.`current_rank` IS OLD.`current_rank`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a turn starts only when the prize passes on'); END;
--> statement-breakpoint
DROP TRIGGER `prize_claims_change_needs_revision`;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_change_needs_revision` BEFORE UPDATE ON `prize_claims`
WHEN NEW.`revision` = OLD.`revision` AND (
  NEW.`status` IS NOT OLD.`status` OR NEW.`current_rank` IS NOT OLD.`current_rank` OR
  NEW.`contacted_at` IS NOT OLD.`contacted_at` OR NEW.`closed_at` IS NOT OLD.`closed_at` OR
  NEW.`note` IS NOT OLD.`note` OR NEW.`turn_started_at` IS NOT OLD.`turn_started_at` OR
  NEW.`claimed_at` IS NOT OLD.`claimed_at` OR NEW.`updated_at` IS NOT OLD.`updated_at`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: every prize claim change must advance its revision'); END;
