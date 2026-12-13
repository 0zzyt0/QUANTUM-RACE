CREATE TABLE `giveaway_publication_destinations` (
	`draw_id` text PRIMARY KEY NOT NULL,
	`repo_id` integer NOT NULL,
	`full_name` text NOT NULL,
	`branch` text NOT NULL,
	`pinned_at` integer NOT NULL,
	`actor` text NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER `giveaway_publication_destinations_no_update` BEFORE UPDATE ON `giveaway_publication_destinations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publication destinations are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_publication_destinations_no_delete` BEFORE DELETE ON `giveaway_publication_destinations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publication destinations are immutable'); END;
