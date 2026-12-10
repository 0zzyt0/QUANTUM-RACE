CREATE TABLE `subscription_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`user_id` integer,
	`kind` text NOT NULL,
	`tier` text,
	`quantity` integer,
	`months` integer,
	`anonymous` integer DEFAULT false NOT NULL,
	`loyalty_qp` integer NOT NULL,
	`outcome` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "subscription_events_kind" CHECK("subscription_events"."kind" IN ('sub', 'resub', 'gift', 'gift_received', 'end')),
	CONSTRAINT "subscription_events_outcome" CHECK("subscription_events"."outcome" IN ('applied', 'paused', 'demo'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_events_event_uq` ON `subscription_events` (`event_id`);--> statement-breakpoint
CREATE INDEX `subscription_events_at_idx` ON `subscription_events` (`at`);--> statement-breakpoint
-- QR-053: the subscription history is append-only (no update, delete or replace).
CREATE TRIGGER `subscription_events_no_update` BEFORE UPDATE ON `subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: subscription events cannot be changed'); END;
--> statement-breakpoint
CREATE TRIGGER `subscription_events_no_delete` BEFORE DELETE ON `subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: subscription events cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `subscription_events_no_replace` BEFORE INSERT ON `subscription_events`
WHEN EXISTS (SELECT 1 FROM `subscription_events` WHERE `id` = NEW.`id` OR `event_id` = NEW.`event_id`)
  OR typeof(NEW.`at`) <> 'integer' OR typeof(NEW.`loyalty_qp`) <> 'integer' OR NEW.`loyalty_qp` < 0
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: subscription events are recorded once'); END;
