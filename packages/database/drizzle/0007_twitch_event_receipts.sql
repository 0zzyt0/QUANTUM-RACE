CREATE TABLE `twitch_event_receipts` (
	`message_id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`twitch_user_id` text,
	`outcome` text NOT NULL,
	`sent_at` integer NOT NULL,
	`received_at` integer NOT NULL
);
--> statement-breakpoint
-- QR-036: receipts are append-only and can never be replaced, so a Twitch
-- message id that was processed once can never be processed again.
CREATE TRIGGER `twitch_event_receipts_no_update` BEFORE UPDATE ON `twitch_event_receipts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: twitch_event_receipts'); END;
--> statement-breakpoint
CREATE TRIGGER `twitch_event_receipts_no_delete` BEFORE DELETE ON `twitch_event_receipts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: twitch_event_receipts'); END;
--> statement-breakpoint
CREATE TRIGGER `twitch_event_receipts_no_replace` BEFORE INSERT ON `twitch_event_receipts`
WHEN EXISTS (SELECT 1 FROM `twitch_event_receipts` WHERE `message_id` = NEW.`message_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: twitch_event_receipts rows can never be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `twitch_event_receipts_valid` BEFORE INSERT ON `twitch_event_receipts`
WHEN NEW.`outcome` NOT IN ('applied', 'paused', 'ignored', 'demo')
  OR typeof(NEW.`sent_at`) <> 'integer' OR typeof(NEW.`received_at`) <> 'integer'
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: invalid twitch event receipt'); END;
