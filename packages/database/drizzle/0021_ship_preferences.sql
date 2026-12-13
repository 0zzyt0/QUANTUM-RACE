CREATE TABLE `ship_preferences` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`ship_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ship_preferences_ship" CHECK("ship_preferences"."ship_id" IN ('falcon','lance','manta','hammer','wasp','raven','trident','mule'))
);
--> statement-breakpoint
CREATE INDEX `ship_preferences_ship_idx` ON `ship_preferences` (`ship_id`);