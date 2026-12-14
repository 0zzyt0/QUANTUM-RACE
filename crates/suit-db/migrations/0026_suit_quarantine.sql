-- SUIT 0026 (ADR-0023 §4): viewer quarantine as an append-only event log.
-- The current state of a viewer is the action of its newest row. A viewer
-- with no rows is not quarantined. Quarantine is separate from the v1
-- earning blacklist (`application_settings` key `earning_blacklist_v1`).
-- Objects created by SUIT migrations use the `suit_` prefix so the v1 schema
-- parity test can tell them apart.
CREATE TABLE `suit_viewer_quarantine_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`action` text NOT NULL,
	`reason` text NOT NULL,
	`actor` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "suit_quarantine_action" CHECK("action" IN ('quarantine', 'release')),
	CONSTRAINT "suit_quarantine_reason" CHECK(length(trim("reason")) >= 3),
	CONSTRAINT "suit_quarantine_actor" CHECK(length(trim("actor")) > 0),
	CONSTRAINT "suit_quarantine_event" CHECK(length(trim("event_id")) > 0),
	CONSTRAINT "suit_quarantine_time" CHECK(typeof("created_at") = 'integer' AND "created_at" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suit_quarantine_event_uq` ON `suit_viewer_quarantine_events` (`event_id`);
--> statement-breakpoint
CREATE INDEX `suit_quarantine_user_idx` ON `suit_viewer_quarantine_events` (`user_id`, `id`);
--> statement-breakpoint
CREATE TRIGGER `suit_quarantine_no_update` BEFORE UPDATE ON `suit_viewer_quarantine_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: suit_viewer_quarantine_events cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `suit_quarantine_no_delete` BEFORE DELETE ON `suit_viewer_quarantine_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: suit_viewer_quarantine_events cannot be deleted'); END;
--> statement-breakpoint
-- Every row must change the state: quarantine a free viewer or release a quarantined one.
CREATE TRIGGER `suit_quarantine_alternates` BEFORE INSERT ON `suit_viewer_quarantine_events`
WHEN NEW.`action` IS COALESCE((SELECT `action` FROM `suit_viewer_quarantine_events`
  WHERE `user_id` = NEW.`user_id` ORDER BY `id` DESC LIMIT 1), 'release')
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: quarantine state unchanged'); END;
