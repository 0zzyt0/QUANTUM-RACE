ALTER TABLE `prize_claims` ADD `candidates_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `prize_claims` ADD `current_rank` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- ADR-0016 (owner decision 2026-12-07): the prize passes winner → reserve 2 →
-- reserve 3. The chain is fixed at the reveal and the turn only moves forward.
DROP TRIGGER `prize_claims_identity_immutable`;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_identity_immutable` BEFORE UPDATE OF `season_id`, `draw_id`, `winner_user_id`, `prize`, `claim_deadline_at`, `created_at`, `candidates_json` ON `prize_claims`
WHEN NEW.`season_id` IS NOT OLD.`season_id` OR NEW.`draw_id` IS NOT OLD.`draw_id`
  OR NEW.`winner_user_id` IS NOT OLD.`winner_user_id` OR NEW.`prize` IS NOT OLD.`prize`
  OR NEW.`claim_deadline_at` IS NOT OLD.`claim_deadline_at` OR NEW.`created_at` IS NOT OLD.`created_at`
  OR NEW.`candidates_json` IS NOT OLD.`candidates_json`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: prize claim identity can never change'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_chain_insert` BEFORE INSERT ON `prize_claims`
WHEN NEW.`current_rank` IS NOT 1 OR json_valid(NEW.`candidates_json`) = 0
  OR json_array_length(NEW.`candidates_json`) < 1 OR json_array_length(NEW.`candidates_json`) > 10
  OR json_extract(NEW.`candidates_json`, '$[0].userId') IS NOT NEW.`winner_user_id`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: invalid prize claim chain'); END;
--> statement-breakpoint
DROP TRIGGER `prize_claims_status_flow`;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_status_flow` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN NEW.`status` IS NOT OLD.`status` AND (OLD.`status` || '>' || NEW.`status`) NOT IN (
  'pending>contacted', 'pending>delivered', 'pending>forfeited',
  'contacted>delivered', 'contacted>forfeited', 'contacted>pending')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: forbidden prize claim transition'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_turn_forward` BEFORE UPDATE OF `current_rank` ON `prize_claims`
WHEN NEW.`current_rank` IS NOT OLD.`current_rank` AND (
  NEW.`current_rank` IS NOT OLD.`current_rank` + 1 OR NEW.`status` IS NOT 'pending'
  OR NEW.`current_rank` > json_array_length(OLD.`candidates_json`))
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: the prize passes to the next reserve only'); END;
--> statement-breakpoint
-- Going back to «pending» from «contacted» is only allowed when the turn passes on.
CREATE TRIGGER `prize_claims_pending_needs_turn` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN OLD.`status` = 'contacted' AND NEW.`status` = 'pending' AND NEW.`current_rank` IS NOT OLD.`current_rank` + 1
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: back to pending only for the next reserve'); END;
