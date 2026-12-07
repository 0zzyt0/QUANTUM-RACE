CREATE TABLE `prize_contacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`claim_id` integer NOT NULL,
	`rank` integer NOT NULL,
	`medium` text NOT NULL,
	`contacted_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`claim_id`) REFERENCES `prize_claims`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `prize_claims` ADD `candidates_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `prize_claims` ADD `current_rank` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- ADR-0016 (owner decision 2026-12-07): the prize passes winner → 2nd → 3rd.
-- The chain is fixed at the reveal and the turn only moves forward.
DROP TRIGGER `prize_claims_identity_immutable`;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_identity_immutable` BEFORE UPDATE OF `season_id`, `draw_id`, `winner_user_id`, `prize`, `claim_deadline_at`, `created_at`, `candidates_json` ON `prize_claims`
WHEN NEW.`season_id` IS NOT OLD.`season_id` OR NEW.`draw_id` IS NOT OLD.`draw_id`
  OR NEW.`winner_user_id` IS NOT OLD.`winner_user_id` OR NEW.`prize` IS NOT OLD.`prize`
  OR NEW.`claim_deadline_at` IS NOT OLD.`claim_deadline_at` OR NEW.`created_at` IS NOT OLD.`created_at`
  OR NEW.`candidates_json` IS NOT OLD.`candidates_json`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: prize claim identity can never change'); END;
--> statement-breakpoint
-- Review R3: a claim can never be replaced (INSERT OR REPLACE), and it must
-- belong to the finalized draw of its season and name that draw's winner first.
CREATE TRIGGER `prize_claims_no_replace` BEFORE INSERT ON `prize_claims`
WHEN EXISTS (SELECT 1 FROM `prize_claims` WHERE `season_id` = NEW.`season_id` OR `draw_id` = NEW.`draw_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: prize claims can never be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_match_draw` BEFORE INSERT ON `prize_claims`
WHEN NOT EXISTS (
    SELECT 1 FROM `giveaway_draws` d JOIN `giveaway_seasons` s ON s.`id` = d.`season_id`
    WHERE d.`draw_id` = NEW.`draw_id` AND d.`season_id` = NEW.`season_id`
      AND d.`winner_user_id` = NEW.`winner_user_id` AND s.`state` = 'WINNER_REVEALED')
  OR NEW.`current_rank` IS NOT 1 OR json_valid(NEW.`candidates_json`) = 0
  OR json_array_length(NEW.`candidates_json`) < 1 OR json_array_length(NEW.`candidates_json`) > 10
  OR json_extract(NEW.`candidates_json`, '$[0].userId') IS NOT NEW.`winner_user_id`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a prize claim must match its finalized draw and winner'); END;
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
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: the prize passes to the next candidate only'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_pending_needs_turn` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN OLD.`status` = 'contacted' AND NEW.`status` = 'pending' AND NEW.`current_rank` IS NOT OLD.`current_rank` + 1
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: back to pending only for the next candidate'); END;
--> statement-breakpoint
-- Review R3: closing time is set exactly when the claim closes.
CREATE TRIGGER `prize_claims_closed_coherent` BEFORE UPDATE ON `prize_claims`
WHEN (NEW.`status` IN ('delivered', 'forfeited')) <> (NEW.`closed_at` IS NOT NULL)
  OR (NEW.`status` = 'contacted' AND NEW.`contacted_at` IS NULL)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent prize claim times'); END;
--> statement-breakpoint
-- Contacts (owner policy): append-only, for an open claim, current candidate.
CREATE TRIGGER `prize_contacts_no_update` BEFORE UPDATE ON `prize_contacts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize_contacts'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_contacts_no_delete` BEFORE DELETE ON `prize_contacts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize_contacts'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_contacts_valid` BEFORE INSERT ON `prize_contacts`
WHEN NEW.`medium` NOT IN ('twitch_whisper', 'discord', 'email', 'other')
  OR typeof(NEW.`contacted_at`) <> 'integer'
  OR NOT EXISTS (SELECT 1 FROM `prize_claims` c WHERE c.`id` = NEW.`claim_id`
    AND c.`status` IN ('pending', 'contacted') AND c.`current_rank` = NEW.`rank`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: invalid prize contact'); END;
