CREATE TABLE `prize_claims` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season_id` integer NOT NULL,
	`draw_id` text NOT NULL,
	`winner_user_id` integer NOT NULL,
	`prize` text,
	`status` text NOT NULL,
	`claim_deadline_at` integer NOT NULL,
	`contacted_at` integer,
	`closed_at` integer,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`winner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `prize_claims_season_id_unique` ON `prize_claims` (`season_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `prize_claims_draw_id_unique` ON `prize_claims` (`draw_id`);--> statement-breakpoint
-- QR-009: a claim belongs to its season, draw and winner forever; it can never
-- be deleted; its status only moves forward and is closed once.
CREATE TRIGGER `prize_claims_no_delete` BEFORE DELETE ON `prize_claims`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize_claims'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_identity_immutable` BEFORE UPDATE OF `season_id`, `draw_id`, `winner_user_id`, `prize`, `claim_deadline_at`, `created_at` ON `prize_claims`
WHEN NEW.`season_id` IS NOT OLD.`season_id` OR NEW.`draw_id` IS NOT OLD.`draw_id`
  OR NEW.`winner_user_id` IS NOT OLD.`winner_user_id` OR NEW.`prize` IS NOT OLD.`prize`
  OR NEW.`claim_deadline_at` IS NOT OLD.`claim_deadline_at` OR NEW.`created_at` IS NOT OLD.`created_at`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: prize claim identity can never change'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_valid_insert` BEFORE INSERT ON `prize_claims`
WHEN NEW.`status` IS NOT 'pending' OR NEW.`contacted_at` IS NOT NULL OR NEW.`closed_at` IS NOT NULL
  OR typeof(NEW.`claim_deadline_at`) <> 'integer' OR NEW.`claim_deadline_at` <= NEW.`created_at`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a prize claim starts pending'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_status_flow` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN NEW.`status` IS NOT OLD.`status` AND (OLD.`status` || '>' || NEW.`status`) NOT IN (
  'pending>contacted', 'pending>delivered', 'pending>forfeited',
  'contacted>delivered', 'contacted>forfeited')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: forbidden prize claim transition'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_claims_closed_frozen` BEFORE UPDATE ON `prize_claims`
WHEN OLD.`status` IN ('delivered', 'forfeited')
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: a closed prize claim can never change'); END;
