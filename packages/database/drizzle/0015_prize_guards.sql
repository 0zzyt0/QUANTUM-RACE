-- QR-050 review K2 (ChatGPT QR-048/049 review): database guards for the prize
-- chain beyond the update coherence of 0014.
-- A claim starts with nobody having claimed it and the winner's turn open.
CREATE TRIGGER `prize_claims_insert_fresh` BEFORE INSERT ON `prize_claims`
WHEN NEW.`claimed_at` IS NOT NULL
  OR (NEW.`turn_started_at` IS NOT NULL AND NEW.`turn_started_at` IS NOT NEW.`created_at`)
  OR NEW.`updated_at` IS NOT NEW.`created_at`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a prize claim starts fresh'); END;
--> statement-breakpoint
-- Time never goes back on a claim.
CREATE TRIGGER `prize_claims_time_forward` BEFORE UPDATE ON `prize_claims`
WHEN typeof(NEW.`updated_at`) <> 'integer' OR NEW.`updated_at` < OLD.`updated_at`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: prize claim time cannot go back'); END;
--> statement-breakpoint
-- A claim time is recorded once per turn, inside that turn, never in the future
-- of the change that records it; it is cleared only when the prize passes on.
CREATE TRIGGER `prize_claims_claimed_once` BEFORE UPDATE OF `claimed_at` ON `prize_claims`
WHEN NEW.`claimed_at` IS NOT OLD.`claimed_at` AND (
  (OLD.`claimed_at` IS NOT NULL AND NEW.`current_rank` IS OLD.`current_rank`)
  OR (NEW.`claimed_at` IS NOT NULL AND (
    typeof(NEW.`claimed_at`) <> 'integer'
    OR NEW.`claimed_at` < COALESCE(OLD.`turn_started_at`, OLD.`created_at`)
    OR NEW.`claimed_at` > NEW.`updated_at`)))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a claim time is recorded once, inside its turn'); END;
--> statement-breakpoint
-- Passing the prize on opens the next turn now: a fresh start time (not
-- earlier than the previous turn or change), no claim and no contact carried.
CREATE TRIGGER `prize_claims_next_turn_fresh` BEFORE UPDATE OF `current_rank` ON `prize_claims`
WHEN NEW.`current_rank` IS NOT OLD.`current_rank` AND (
  NEW.`turn_started_at` IS NULL OR typeof(NEW.`turn_started_at`) <> 'integer'
  OR NEW.`turn_started_at` < COALESCE(OLD.`turn_started_at`, OLD.`created_at`)
  OR NEW.`turn_started_at` < OLD.`updated_at`
  OR NEW.`turn_started_at` > NEW.`updated_at`
  OR NEW.`claimed_at` IS NOT NULL OR NEW.`contacted_at` IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: the next turn starts fresh, now'); END;
--> statement-breakpoint
-- Nobody claimed it only after the LAST person of the chain had their turn.
CREATE TRIGGER `prize_claims_no_early_forfeit` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN NEW.`status` = 'forfeited' AND OLD.`status` IS NOT 'forfeited'
  AND NEW.`current_rank` < json_array_length(OLD.`candidates_json`)
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: the prize still has people in its chain'); END;
