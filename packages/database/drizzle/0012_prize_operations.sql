CREATE TABLE `prize_operations` (
	`op_id` text PRIMARY KEY NOT NULL,
	`claim_id` integer NOT NULL,
	`action` text NOT NULL,
	`rank` integer NOT NULL,
	`revision_after` integer NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `prize_claims` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TRIGGER `prize_claims_revision_step` BEFORE UPDATE OF `revision` ON `prize_claims`
WHEN NEW.`revision` <> OLD.`revision` + 1
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: prize claim revision moves forward by one'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_operations_no_update` BEFORE UPDATE ON `prize_operations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize operations are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_operations_no_delete` BEFORE DELETE ON `prize_operations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize operations are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_operations_no_replace` BEFORE INSERT ON `prize_operations`
WHEN EXISTS (SELECT 1 FROM `prize_operations` WHERE `op_id` = NEW.`op_id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize operations are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `prize_contacts_no_replace` BEFORE INSERT ON `prize_contacts`
WHEN NEW.`id` IS NOT NULL AND EXISTS (SELECT 1 FROM `prize_contacts` WHERE `id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize contacts are immutable'); END;
