CREATE TABLE `giveaway_commitments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season_id` integer NOT NULL,
	`draw_id` text NOT NULL,
	`commitment` text NOT NULL,
	`seed_sealed` text NOT NULL,
	`cutoff_unix_ms` integer NOT NULL,
	`scheduled_draw_unix_ms` integer NOT NULL,
	`chain_hash` text NOT NULL,
	`target_round` text NOT NULL,
	`manifest_json` text NOT NULL,
	`manifest_hash` text NOT NULL,
	`environment` text NOT NULL,
	`created_at` integer NOT NULL,
	`actor` text NOT NULL,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_commitments_season_uq` ON `giveaway_commitments` (`season_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_commitments_draw_uq` ON `giveaway_commitments` (`draw_id`);--> statement-breakpoint
CREATE TABLE `giveaway_draws` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season_id` integer NOT NULL,
	`draw_id` text NOT NULL,
	`round` text NOT NULL,
	`randomness` text NOT NULL,
	`signature` text NOT NULL,
	`counter` text NOT NULL,
	`selected_index` text NOT NULL,
	`winner_name` text NOT NULL,
	`winner_user_id` integer NOT NULL,
	`envelope_json` text NOT NULL,
	`finalized_at` integer NOT NULL,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`winner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_draws_season_uq` ON `giveaway_draws` (`season_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_draws_draw_uq` ON `giveaway_draws` (`draw_id`);--> statement-breakpoint
CREATE TABLE `giveaway_publications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`draw_id` text NOT NULL,
	`kind` text NOT NULL,
	`url` text NOT NULL,
	`recorded_at` integer NOT NULL,
	`actor` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_publications_kind_uq` ON `giveaway_publications` (`draw_id`,`kind`);--> statement-breakpoint
CREATE TABLE `giveaway_snapshot_entries` (
	`draw_id` text NOT NULL,
	`name` text NOT NULL,
	`weight` integer NOT NULL,
	`user_id` integer NOT NULL,
	PRIMARY KEY(`draw_id`, `name`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_snapshot_entries_user_uq` ON `giveaway_snapshot_entries` (`draw_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `giveaway_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season_id` integer NOT NULL,
	`draw_id` text NOT NULL,
	`snapshot_text` text NOT NULL,
	`snapshot_hash` text NOT NULL,
	`total_tickets` text NOT NULL,
	`participant_count` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_snapshots_season_uq` ON `giveaway_snapshots` (`season_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `giveaway_snapshots_draw_uq` ON `giveaway_snapshots` (`draw_id`);--> statement-breakpoint
-- QR-030 (owner decision 2026-12-01): public aliases are removed entirely; the
-- public participant name is the viewer's Twitch login.
DROP TRIGGER IF EXISTS `users_alias_immutable`;--> statement-breakpoint
DELETE FROM `application_settings` WHERE `key` = 'alias_salt';--> statement-breakpoint
DROP INDEX `users_alias_uq`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `alias`;