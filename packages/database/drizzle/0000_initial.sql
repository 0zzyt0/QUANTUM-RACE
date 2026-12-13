CREATE TABLE `application_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`action` text NOT NULL,
	`actor` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`payload_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_logs_hash_uq` ON `audit_logs` (`hash`);--> statement-breakpoint
CREATE INDEX `audit_logs_action_idx` ON `audit_logs` (`action`);--> statement-breakpoint
CREATE TABLE `gift_subscription_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`gifter_user_id` integer,
	`is_anonymous` integer NOT NULL,
	`tier` text NOT NULL,
	`quantity` integer NOT NULL,
	`loyalty_qp_awarded` integer NOT NULL,
	`rule_version` integer NOT NULL,
	`received_at` integer NOT NULL,
	FOREIGN KEY (`gifter_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "gift_sub_quantity_positive" CHECK("gift_subscription_events"."quantity" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gift_sub_events_event_id_uq` ON `gift_subscription_events` (`event_id`);--> statement-breakpoint
CREATE TABLE `giveaway_seasons` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`state` text NOT NULL,
	`opens_at` integer NOT NULL,
	`closes_at` integer NOT NULL,
	`draw_at` integer NOT NULL,
	`timezone` text NOT NULL,
	`prize_summary` text,
	`rules_text` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`locked_at` integer,
	CONSTRAINT "season_window" CHECK("giveaway_seasons"."closes_at" > "giveaway_seasons"."opens_at" AND "giveaway_seasons"."draw_at" >= "giveaway_seasons"."closes_at")
);
--> statement-breakpoint
CREATE INDEX `giveaway_seasons_state_idx` ON `giveaway_seasons` (`state`);--> statement-breakpoint
CREATE TABLE `presence_intervals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`category` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer NOT NULL,
	`minutes` integer NOT NULL,
	`method` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "presence_minutes_positive" CHECK("presence_intervals"."minutes" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `presence_intervals_event_id_uq` ON `presence_intervals` (`event_id`);--> statement-breakpoint
CREATE INDEX `presence_intervals_user_idx` ON `presence_intervals` (`user_id`,`ended_at`);--> statement-breakpoint
CREATE TABLE `quantum_balances` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`giveaway_qp` integer DEFAULT 0 NOT NULL,
	`loyalty_qp` integer DEFAULT 0 NOT NULL,
	`lifetime_giveaway_qp` integer DEFAULT 0 NOT NULL,
	`lifetime_loyalty_qp` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quantum_bal_giveaway_nonneg" CHECK("quantum_balances"."giveaway_qp" >= 0),
	CONSTRAINT "quantum_bal_loyalty_nonneg" CHECK("quantum_balances"."loyalty_qp" >= 0)
);
--> statement-breakpoint
CREATE TABLE `quantum_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`amount` integer NOT NULL,
	`source` text NOT NULL,
	`rule_version` integer NOT NULL,
	`reason` text,
	`actor` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quantum_tx_kind" CHECK("quantum_transactions"."kind" IN ('giveaway','loyalty')),
	CONSTRAINT "quantum_tx_amount_nonzero" CHECK("quantum_transactions"."amount" <> 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quantum_tx_event_id_uq` ON `quantum_transactions` (`event_id`);--> statement-breakpoint
CREATE INDEX `quantum_tx_user_idx` ON `quantum_transactions` (`user_id`,`kind`,`created_at`);--> statement-breakpoint
CREATE TABLE `quiz_results` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`quiz_session_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`position` integer NOT NULL,
	`score` integer NOT NULL,
	`tickets_awarded` integer NOT NULL,
	FOREIGN KEY (`quiz_session_id`) REFERENCES `quiz_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_results_session_position_uq` ON `quiz_results` (`quiz_session_id`,`position`);--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_results_session_user_uq` ON `quiz_results` (`quiz_session_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `quiz_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`quiz_id` text NOT NULL,
	`event_id` text NOT NULL,
	`season_id` integer NOT NULL,
	`completed_at` integer NOT NULL,
	`rewarded_at` integer NOT NULL,
	`rule_version` integer NOT NULL,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_sessions_quiz_id_uq` ON `quiz_sessions` (`quiz_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_sessions_event_id_uq` ON `quiz_sessions` (`event_id`);--> statement-breakpoint
CREATE TABLE `reward_rules` (
	`version` integer PRIMARY KEY NOT NULL,
	`config_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `subscription_status` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`tier` text,
	`is_gift` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ticket_balances` (
	`user_id` integer NOT NULL,
	`season_id` integer NOT NULL,
	`tickets` integer DEFAULT 0 NOT NULL,
	`loyalty_bonus_tickets` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `season_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ticket_bal_nonneg" CHECK("ticket_balances"."tickets" >= 0 AND "ticket_balances"."loyalty_bonus_tickets" >= 0)
);
--> statement-breakpoint
CREATE INDEX `ticket_bal_season_idx` ON `ticket_balances` (`season_id`);--> statement-breakpoint
CREATE TABLE `ticket_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`season_id` integer NOT NULL,
	`amount` integer NOT NULL,
	`source` text NOT NULL,
	`reference` text,
	`reason` text,
	`actor` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ticket_tx_amount_nonzero" CHECK("ticket_transactions"."amount" <> 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_tx_event_id_uq` ON `ticket_transactions` (`event_id`);--> statement-breakpoint
CREATE INDEX `ticket_tx_season_user_idx` ON `ticket_transactions` (`season_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`twitch_user_id` text NOT NULL,
	`login` text NOT NULL,
	`display_name` text NOT NULL,
	`alias` text NOT NULL,
	`is_follower` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`anonymized_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_twitch_user_id_uq` ON `users` (`twitch_user_id`);--> statement-breakpoint
CREATE INDEX `users_login_idx` ON `users` (`login`);