#### index audit_logs_action_idx ON audit_logs
CREATE INDEX `audit_logs_action_idx` ON `audit_logs` (`action`);

#### index audit_logs_hash_uq ON audit_logs
CREATE UNIQUE INDEX `audit_logs_hash_uq` ON `audit_logs` (`hash`);

#### index gift_sub_events_event_id_uq ON gift_subscription_events
CREATE UNIQUE INDEX `gift_sub_events_event_id_uq` ON `gift_subscription_events` (`event_id`);

#### index giveaway_commitments_draw_uq ON giveaway_commitments
CREATE UNIQUE INDEX `giveaway_commitments_draw_uq` ON `giveaway_commitments` (`draw_id`);

#### index giveaway_commitments_season_uq ON giveaway_commitments
CREATE UNIQUE INDEX `giveaway_commitments_season_uq` ON `giveaway_commitments` (`season_id`);

#### index giveaway_draws_draw_uq ON giveaway_draws
CREATE UNIQUE INDEX `giveaway_draws_draw_uq` ON `giveaway_draws` (`draw_id`);

#### index giveaway_draws_season_uq ON giveaway_draws
CREATE UNIQUE INDEX `giveaway_draws_season_uq` ON `giveaway_draws` (`season_id`);

#### index giveaway_publications_kind_uq ON giveaway_publications
CREATE UNIQUE INDEX `giveaway_publications_kind_uq` ON `giveaway_publications` (`draw_id`,`kind`);

#### index giveaway_seasons_single_open ON giveaway_seasons
CREATE UNIQUE INDEX `giveaway_seasons_single_open` ON `giveaway_seasons` (`state`) WHERE `state` = 'OPEN';

#### index giveaway_seasons_state_idx ON giveaway_seasons
CREATE INDEX `giveaway_seasons_state_idx` ON `giveaway_seasons` (`state`);

#### index giveaway_snapshot_entries_user_uq ON giveaway_snapshot_entries
CREATE UNIQUE INDEX `giveaway_snapshot_entries_user_uq` ON `giveaway_snapshot_entries` (`draw_id`,`user_id`);

#### index giveaway_snapshots_draw_uq ON giveaway_snapshots
CREATE UNIQUE INDEX `giveaway_snapshots_draw_uq` ON `giveaway_snapshots` (`draw_id`);

#### index giveaway_snapshots_season_uq ON giveaway_snapshots
CREATE UNIQUE INDEX `giveaway_snapshots_season_uq` ON `giveaway_snapshots` (`season_id`);

#### index presence_intervals_event_id_uq ON presence_intervals
CREATE UNIQUE INDEX `presence_intervals_event_id_uq` ON `presence_intervals` (`event_id`);

#### index presence_intervals_user_idx ON presence_intervals
CREATE INDEX `presence_intervals_user_idx` ON `presence_intervals` (`user_id`,`ended_at`);

#### index prize_claims_draw_id_unique ON prize_claims
CREATE UNIQUE INDEX `prize_claims_draw_id_unique` ON `prize_claims` (`draw_id`);

#### index prize_claims_season_id_unique ON prize_claims
CREATE UNIQUE INDEX `prize_claims_season_id_unique` ON `prize_claims` (`season_id`);

#### index quantum_tx_event_id_uq ON quantum_transactions
CREATE UNIQUE INDEX `quantum_tx_event_id_uq` ON `quantum_transactions` (`event_id`);

#### index quantum_tx_user_idx ON quantum_transactions
CREATE INDEX `quantum_tx_user_idx` ON `quantum_transactions` (`user_id`,`kind`,`created_at`);

#### index quiz_live_events_seq_uq ON quiz_live_events
CREATE UNIQUE INDEX `quiz_live_events_seq_uq` ON `quiz_live_events` (`session_id`,`seq`);

#### index quiz_live_status_idx ON quiz_live_sessions
CREATE INDEX `quiz_live_status_idx` ON `quiz_live_sessions` (`status`);

#### index quiz_questions_active_idx ON quiz_questions
CREATE INDEX `quiz_questions_active_idx` ON `quiz_questions` (`active`,`difficulty`);

#### index quiz_results_session_position_uq ON quiz_results
CREATE UNIQUE INDEX `quiz_results_session_position_uq` ON `quiz_results` (`quiz_session_id`,`position`);

#### index quiz_results_session_user_uq ON quiz_results
CREATE UNIQUE INDEX `quiz_results_session_user_uq` ON `quiz_results` (`quiz_session_id`,`user_id`);

#### index quiz_sessions_event_id_uq ON quiz_sessions
CREATE UNIQUE INDEX `quiz_sessions_event_id_uq` ON `quiz_sessions` (`event_id`);

#### index quiz_sessions_quiz_id_uq ON quiz_sessions
CREATE UNIQUE INDEX `quiz_sessions_quiz_id_uq` ON `quiz_sessions` (`quiz_id`);

#### index quiz_usage_session_question_uq ON quiz_question_usage
CREATE UNIQUE INDEX `quiz_usage_session_question_uq` ON `quiz_question_usage` (`session_id`,`question_id`);

#### index quiz_wallet_rewards_event_id_uq ON quiz_wallet_rewards
CREATE UNIQUE INDEX quiz_wallet_rewards_event_id_uq ON quiz_wallet_rewards (event_id);

#### index quiz_wallet_rewards_quiz_id_uq ON quiz_wallet_rewards
CREATE UNIQUE INDEX quiz_wallet_rewards_quiz_id_uq ON quiz_wallet_rewards (quiz_id);

#### index ship_preferences_ship_idx ON ship_preferences
CREATE INDEX `ship_preferences_ship_idx` ON `ship_preferences` (`ship_id`);

#### index subscription_events_at_idx ON subscription_events
CREATE INDEX `subscription_events_at_idx` ON `subscription_events` (`at`);

#### index subscription_events_event_uq ON subscription_events
CREATE UNIQUE INDEX `subscription_events_event_uq` ON `subscription_events` (`event_id`);

#### index ticket_bal_season_idx ON ticket_balances
CREATE INDEX `ticket_bal_season_idx` ON `ticket_balances` (`season_id`);

#### index ticket_tx_event_id_uq ON ticket_transactions
CREATE UNIQUE INDEX `ticket_tx_event_id_uq` ON `ticket_transactions` (`event_id`);

#### index ticket_tx_season_user_idx ON ticket_transactions
CREATE INDEX `ticket_tx_season_user_idx` ON `ticket_transactions` (`season_id`,`user_id`);

#### index users_login_idx ON users
CREATE INDEX `users_login_idx` ON `users` (`login`);

#### index users_twitch_user_id_uq ON users
CREATE UNIQUE INDEX `users_twitch_user_id_uq` ON `users` (`twitch_user_id`);

#### index wallet_activation_once ON audit_logs
CREATE UNIQUE INDEX wallet_activation_once ON audit_logs(action) WHERE action = 'wallet.production_activated';

#### index wallet_tx_event_uq ON ticket_wallet_transactions
CREATE UNIQUE INDEX `wallet_tx_event_uq` ON `ticket_wallet_transactions` (`event_id`);

#### index wallet_tx_user_idx ON ticket_wallet_transactions
CREATE INDEX `wallet_tx_user_idx` ON `ticket_wallet_transactions` (`user_id`);

#### table application_settings ON application_settings
CREATE TABLE `application_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` integer NOT NULL
);

#### table audit_logs ON audit_logs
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

#### table database_migrations ON database_migrations
CREATE TABLE database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL);

#### table gift_subscription_events ON gift_subscription_events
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

#### table giveaway_commitments ON giveaway_commitments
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

#### table giveaway_draws ON giveaway_draws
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

#### table giveaway_publication_destinations ON giveaway_publication_destinations
CREATE TABLE `giveaway_publication_destinations` (
	`draw_id` text PRIMARY KEY NOT NULL,
	`repo_id` integer NOT NULL,
	`full_name` text NOT NULL,
	`branch` text NOT NULL,
	`pinned_at` integer NOT NULL,
	`actor` text NOT NULL
);

#### table giveaway_publications ON giveaway_publications
CREATE TABLE `giveaway_publications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`draw_id` text NOT NULL,
	`kind` text NOT NULL,
	`url` text NOT NULL,
	`recorded_at` integer NOT NULL,
	`actor` text NOT NULL
, `evidence_json` text);

#### table giveaway_seasons ON giveaway_seasons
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

#### table giveaway_snapshot_entries ON giveaway_snapshot_entries
CREATE TABLE `giveaway_snapshot_entries` (
	`draw_id` text NOT NULL,
	`name` text NOT NULL,
	`weight` integer NOT NULL,
	`user_id` integer NOT NULL,
	PRIMARY KEY(`draw_id`, `name`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);

#### table giveaway_snapshots ON giveaway_snapshots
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

#### table presence_intervals ON presence_intervals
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

#### table prize_claims ON prize_claims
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
	`updated_at` integer NOT NULL, `candidates_json` text DEFAULT '[]' NOT NULL, `current_rank` integer DEFAULT 1 NOT NULL, `revision` integer DEFAULT 0 NOT NULL, `turn_started_at` integer, `claimed_at` integer,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`winner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);

#### table prize_contacts ON prize_contacts
CREATE TABLE `prize_contacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`claim_id` integer NOT NULL,
	`rank` integer NOT NULL,
	`medium` text NOT NULL,
	`contacted_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`claim_id`) REFERENCES `prize_claims`(`id`) ON UPDATE no action ON DELETE no action
);

#### table prize_operations ON prize_operations
CREATE TABLE `prize_operations` (
	`op_id` text PRIMARY KEY NOT NULL,
	`claim_id` integer NOT NULL,
	`action` text NOT NULL,
	`rank` integer NOT NULL,
	`revision_after` integer NOT NULL,
	`at` integer NOT NULL
, `intent_sha256` text);

#### table quantum_balances ON quantum_balances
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

#### table quantum_transactions ON quantum_transactions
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

#### table quiz_live_events ON quiz_live_events
CREATE TABLE `quiz_live_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`payload_json` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `quiz_live_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quiz_live_event_type" CHECK("quiz_live_events"."type" IN ('join', 'question', 'answer', 'close', 'void', 'finish', 'abandon'))
);

#### table quiz_live_sessions ON quiz_live_sessions
CREATE TABLE `quiz_live_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`mode` text NOT NULL,
	`seed` integer NOT NULL,
	`rules_json` text NOT NULL,
	`pool_json` text NOT NULL,
	`status` text NOT NULL,
	`season_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`finished_at` integer,
	`reward_session_id` integer, `cycle` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reward_session_id`) REFERENCES `quiz_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quiz_live_status" CHECK("quiz_live_sessions"."status" IN ('lobby', 'running', 'finished', 'rewarded', 'abandoned')),
	CONSTRAINT "quiz_live_mode" CHECK("quiz_live_sessions"."mode" IN ('production', 'demo'))
);

#### table quiz_question_usage ON quiz_question_usage
CREATE TABLE `quiz_question_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`question_id` text NOT NULL,
	`session_id` text NOT NULL,
	`used_at` integer NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `quiz_questions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`session_id`) REFERENCES `quiz_live_sessions`(`id`) ON UPDATE no action ON DELETE no action
);

#### table quiz_questions ON quiz_questions
CREATE TABLE `quiz_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`difficulty` text NOT NULL,
	`category` text NOT NULL,
	`question_json` text NOT NULL,
	`content_hash` text NOT NULL,
	`active` integer NOT NULL,
	`bank_title` text NOT NULL,
	`bank_version` text NOT NULL,
	`imported_at` integer NOT NULL,
	CONSTRAINT "quiz_q_active" CHECK("quiz_questions"."active" IN (0, 1))
);

#### table quiz_results ON quiz_results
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

#### table quiz_sessions ON quiz_sessions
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

#### table quiz_wallet_rewards ON quiz_wallet_rewards
CREATE TABLE quiz_wallet_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  quiz_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  rewarded_at INTEGER NOT NULL,
  rule_version INTEGER NOT NULL,
  results_json TEXT NOT NULL CHECK (json_valid(results_json))
);

#### table reward_rules ON reward_rules
CREATE TABLE `reward_rules` (
	`version` integer PRIMARY KEY NOT NULL,
	`config_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL
);

#### table ship_preferences ON ship_preferences
CREATE TABLE `ship_preferences` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`ship_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ship_preferences_ship" CHECK("ship_preferences"."ship_id" IN ('falcon','lance','manta','hammer','wasp','raven','trident','mule'))
);

#### table sqlite_sequence ON sqlite_sequence
CREATE TABLE sqlite_sequence(name,seq);

#### table subscription_events ON subscription_events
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

#### table subscription_status ON subscription_status
CREATE TABLE `subscription_status` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`tier` text,
	`is_gift` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);

#### table ticket_balances ON ticket_balances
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

#### table ticket_transactions ON ticket_transactions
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

#### table ticket_wallet_transactions ON ticket_wallet_transactions
CREATE TABLE `ticket_wallet_transactions` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `event_id` text NOT NULL,
  `user_id` integer NOT NULL REFERENCES `users`(`id`),
  `amount` integer NOT NULL,
  `source` text NOT NULL,
  `reference` text,
  `actor` text NOT NULL,
  `created_at` integer NOT NULL,
  CONSTRAINT "wallet_tx_amount_nonzero" CHECK("ticket_wallet_transactions"."amount" <> 0)
);

#### table twitch_event_receipts ON twitch_event_receipts
CREATE TABLE `twitch_event_receipts` (
	`message_id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`twitch_user_id` text,
	`outcome` text NOT NULL,
	`sent_at` integer NOT NULL,
	`received_at` integer NOT NULL
);

#### table users ON users
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`twitch_user_id` text NOT NULL,
	`login` text NOT NULL,
	`display_name` text NOT NULL,
	`is_follower` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`anonymized_at` integer
);

#### trigger audit_logs_no_delete ON audit_logs
CREATE TRIGGER `audit_logs_no_delete` BEFORE DELETE ON `audit_logs`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: audit_logs cannot be deleted'); END;

#### trigger audit_logs_no_replace ON audit_logs
CREATE TRIGGER `audit_logs_no_replace` BEFORE INSERT ON `audit_logs`
WHEN EXISTS (SELECT 1 FROM `audit_logs` WHERE `id` = NEW.`id` OR `hash` = NEW.`hash`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: audit_logs rows can never be replaced'); END;

#### trigger audit_logs_no_update ON audit_logs
CREATE TRIGGER `audit_logs_no_update` BEFORE UPDATE ON `audit_logs`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: audit_logs cannot be updated'); END;

#### trigger audit_logs_values ON audit_logs
CREATE TRIGGER `audit_logs_values` BEFORE INSERT ON `audit_logs`
WHEN typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: audit timestamps must be exact integers'); END;

#### trigger gift_sub_values ON gift_subscription_events
CREATE TRIGGER `gift_sub_values` BEFORE INSERT ON `gift_subscription_events`
WHEN typeof(NEW.`quantity`) IS NOT 'integer' OR NEW.`quantity` < 0 OR NEW.`quantity` > 9007199254740991
  OR typeof(NEW.`loyalty_qp_awarded`) IS NOT 'integer' OR NEW.`loyalty_qp_awarded` < 0 OR NEW.`loyalty_qp_awarded` > 9007199254740991
  OR typeof(NEW.`rule_version`) IS NOT 'integer' OR NEW.`rule_version` < 0 OR NEW.`rule_version` > 9007199254740991
  OR typeof(NEW.`received_at`) IS NOT 'integer' OR NEW.`received_at` < 0 OR NEW.`received_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: gift events must use exact integers'); END;

#### trigger gift_subscription_events_no_delete ON gift_subscription_events
CREATE TRIGGER `gift_subscription_events_no_delete` BEFORE DELETE ON `gift_subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: gift_subscription_events cannot be deleted or replaced'); END;

#### trigger gift_subscription_events_no_update ON gift_subscription_events
CREATE TRIGGER `gift_subscription_events_no_update` BEFORE UPDATE ON `gift_subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: gift_subscription_events cannot be updated'); END;

#### trigger giveaway_commitments_no_delete ON giveaway_commitments
CREATE TRIGGER `giveaway_commitments_no_delete` BEFORE DELETE ON `giveaway_commitments`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: commitments are immutable'); END;

#### trigger giveaway_commitments_no_replace ON giveaway_commitments
CREATE TRIGGER `giveaway_commitments_no_replace` BEFORE INSERT ON `giveaway_commitments`
WHEN EXISTS (SELECT 1 FROM `giveaway_commitments` WHERE `id` = NEW.`id` OR `season_id` = NEW.`season_id` OR `draw_id` = NEW.`draw_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: giveaway_commitments rows can never be replaced'); END;

#### trigger giveaway_commitments_no_update ON giveaway_commitments
CREATE TRIGGER `giveaway_commitments_no_update` BEFORE UPDATE ON `giveaway_commitments`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: commitments are immutable'); END;

#### trigger giveaway_commitments_only_open ON giveaway_commitments
CREATE TRIGGER `giveaway_commitments_only_open` BEFORE INSERT ON `giveaway_commitments`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_NOT_OPEN: commit before the entry cutoff'); END;

#### trigger giveaway_draws_no_delete ON giveaway_draws
CREATE TRIGGER `giveaway_draws_no_delete` BEFORE DELETE ON `giveaway_draws`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: the official result is immutable'); END;

#### trigger giveaway_draws_no_replace ON giveaway_draws
CREATE TRIGGER `giveaway_draws_no_replace` BEFORE INSERT ON `giveaway_draws`
WHEN EXISTS (SELECT 1 FROM `giveaway_draws` WHERE `id` = NEW.`id` OR `season_id` = NEW.`season_id` OR `draw_id` = NEW.`draw_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: giveaway_draws rows can never be replaced'); END;

#### trigger giveaway_draws_no_update ON giveaway_draws
CREATE TRIGGER `giveaway_draws_no_update` BEFORE UPDATE ON `giveaway_draws`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: the official result is immutable'); END;

#### trigger giveaway_draws_only_committed ON giveaway_draws
CREATE TRIGGER `giveaway_draws_only_committed` BEFORE INSERT ON `giveaway_draws`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'DRAW_COMMITTED'
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: draw only after DRAW_COMMITTED'); END;

#### trigger giveaway_entries_no_delete ON giveaway_snapshot_entries
CREATE TRIGGER `giveaway_entries_no_delete` BEFORE DELETE ON `giveaway_snapshot_entries`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshot entries are immutable'); END;

#### trigger giveaway_entries_no_update ON giveaway_snapshot_entries
CREATE TRIGGER `giveaway_entries_no_update` BEFORE UPDATE ON `giveaway_snapshot_entries`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshot entries are immutable'); END;

#### trigger giveaway_entries_only_locked ON giveaway_snapshot_entries
CREATE TRIGGER `giveaway_entries_only_locked` BEFORE INSERT ON `giveaway_snapshot_entries`
WHEN (SELECT s.`state` FROM `giveaway_seasons` s JOIN `giveaway_commitments` c ON c.`season_id` = s.`id` WHERE c.`draw_id` = NEW.`draw_id`) IS NOT 'ENTRIES_LOCKED'
  OR EXISTS (SELECT 1 FROM `giveaway_snapshots` WHERE `draw_id` = NEW.`draw_id`)
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: snapshot entries only while capturing the snapshot'); END;

#### trigger giveaway_publication_destinations_no_delete ON giveaway_publication_destinations
CREATE TRIGGER `giveaway_publication_destinations_no_delete` BEFORE DELETE ON `giveaway_publication_destinations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publication destinations are immutable'); END;

#### trigger giveaway_publication_destinations_no_update ON giveaway_publication_destinations
CREATE TRIGGER `giveaway_publication_destinations_no_update` BEFORE UPDATE ON `giveaway_publication_destinations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publication destinations are immutable'); END;

#### trigger giveaway_publications_no_delete ON giveaway_publications
CREATE TRIGGER `giveaway_publications_no_delete` BEFORE DELETE ON `giveaway_publications`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publications are immutable'); END;

#### trigger giveaway_publications_no_replace ON giveaway_publications
CREATE TRIGGER `giveaway_publications_no_replace` BEFORE INSERT ON `giveaway_publications`
WHEN EXISTS (SELECT 1 FROM `giveaway_publications` WHERE `id` = NEW.`id` OR (`draw_id` = NEW.`draw_id` AND `kind` = NEW.`kind`))
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: giveaway_publications rows can never be replaced'); END;

#### trigger giveaway_publications_no_update ON giveaway_publications
CREATE TRIGGER `giveaway_publications_no_update` BEFORE UPDATE ON `giveaway_publications`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publications are immutable'); END;

#### trigger giveaway_snapshot_entries_no_replace ON giveaway_snapshot_entries
CREATE TRIGGER `giveaway_snapshot_entries_no_replace` BEFORE INSERT ON `giveaway_snapshot_entries`
WHEN EXISTS (SELECT 1 FROM `giveaway_snapshot_entries` WHERE `draw_id` = NEW.`draw_id` AND (`name` = NEW.`name` OR `user_id` = NEW.`user_id`))
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: giveaway_snapshot_entries rows can never be replaced'); END;

#### trigger giveaway_snapshots_no_delete ON giveaway_snapshots
CREATE TRIGGER `giveaway_snapshots_no_delete` BEFORE DELETE ON `giveaway_snapshots`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshots are immutable'); END;

#### trigger giveaway_snapshots_no_replace ON giveaway_snapshots
CREATE TRIGGER `giveaway_snapshots_no_replace` BEFORE INSERT ON `giveaway_snapshots`
WHEN EXISTS (SELECT 1 FROM `giveaway_snapshots` WHERE `id` = NEW.`id` OR `season_id` = NEW.`season_id` OR `draw_id` = NEW.`draw_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: giveaway_snapshots rows can never be replaced'); END;

#### trigger giveaway_snapshots_no_update ON giveaway_snapshots
CREATE TRIGGER `giveaway_snapshots_no_update` BEFORE UPDATE ON `giveaway_snapshots`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshots are immutable'); END;

#### trigger giveaway_snapshots_only_locked ON giveaway_snapshots
CREATE TRIGGER `giveaway_snapshots_only_locked` BEFORE INSERT ON `giveaway_snapshots`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'ENTRIES_LOCKED'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: snapshot only at entry lock'); END;

#### trigger presence_intervals_no_delete ON presence_intervals
CREATE TRIGGER `presence_intervals_no_delete` BEFORE DELETE ON `presence_intervals`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: presence_intervals cannot be deleted or replaced'); END;

#### trigger presence_intervals_no_update ON presence_intervals
CREATE TRIGGER `presence_intervals_no_update` BEFORE UPDATE ON `presence_intervals`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: presence_intervals cannot be updated'); END;

#### trigger presence_values ON presence_intervals
CREATE TRIGGER `presence_values` BEFORE INSERT ON `presence_intervals`
WHEN typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`started_at`) IS NOT 'integer' OR NEW.`started_at` < 0 OR NEW.`started_at` > 9007199254740991
  OR typeof(NEW.`ended_at`) IS NOT 'integer' OR NEW.`ended_at` < 0 OR NEW.`ended_at` > 9007199254740991
  OR typeof(NEW.`minutes`) IS NOT 'integer' OR NEW.`minutes` < 0 OR NEW.`minutes` > 9007199254740991 OR NEW.`ended_at` < NEW.`started_at`
BEGIN SELECT RAISE(ABORT, 'RANGE: presence intervals must use exact integers'); END;

#### trigger prize_claims_chain_on_insert ON prize_claims
CREATE TRIGGER `prize_claims_chain_on_insert` BEFORE INSERT ON `prize_claims`
WHEN json_valid(NEW.`candidates_json`) AND json_array_length(NEW.`candidates_json`) > 0 AND (
  json_array_length(NEW.`candidates_json`) IS NOT MIN(
    1 + COALESCE(CAST(json_extract(
      (SELECT `manifest_json` FROM `giveaway_commitments` WHERE `draw_id` = NEW.`draw_id`),
      '$.rules.alternates') AS INTEGER), 0),
    COALESCE((SELECT `participant_count` FROM `giveaway_snapshots` WHERE `draw_id` = NEW.`draw_id`), 0))
  OR EXISTS (
    SELECT 1 FROM json_each(NEW.`candidates_json`) j
    WHERE json_extract(j.`value`, '$.rank') IS NOT j.`key` + 1
      OR NOT EXISTS (
        SELECT 1 FROM `giveaway_snapshot_entries` e
        WHERE e.`draw_id` = NEW.`draw_id`
          AND e.`user_id` = json_extract(j.`value`, '$.userId')
          AND e.`name` = json_extract(j.`value`, '$.name')))
  OR (SELECT COUNT(DISTINCT json_extract(j.`value`, '$.userId')) FROM json_each(NEW.`candidates_json`) j)
    IS NOT json_array_length(NEW.`candidates_json`))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: the prize chain must match the draw'); END;

#### trigger prize_claims_change_needs_revision ON prize_claims
CREATE TRIGGER `prize_claims_change_needs_revision` BEFORE UPDATE ON `prize_claims`
WHEN NEW.`revision` = OLD.`revision` AND (
  NEW.`status` IS NOT OLD.`status` OR NEW.`current_rank` IS NOT OLD.`current_rank` OR
  NEW.`contacted_at` IS NOT OLD.`contacted_at` OR NEW.`closed_at` IS NOT OLD.`closed_at` OR
  NEW.`note` IS NOT OLD.`note` OR NEW.`turn_started_at` IS NOT OLD.`turn_started_at` OR
  NEW.`claimed_at` IS NOT OLD.`claimed_at` OR NEW.`updated_at` IS NOT OLD.`updated_at`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: every prize claim change must advance its revision'); END;

#### trigger prize_claims_claimed_coherent ON prize_claims
CREATE TRIGGER `prize_claims_claimed_coherent` BEFORE UPDATE ON `prize_claims`
WHEN (NEW.`status` = 'claimed' AND NEW.`claimed_at` IS NULL)
  OR (NEW.`status` = 'pending' AND NEW.`claimed_at` IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent prize claim acceptance'); END;

#### trigger prize_claims_claimed_once ON prize_claims
CREATE TRIGGER `prize_claims_claimed_once` BEFORE UPDATE OF `claimed_at` ON `prize_claims`
WHEN NEW.`claimed_at` IS NOT OLD.`claimed_at` AND (
  (OLD.`claimed_at` IS NOT NULL AND NEW.`current_rank` IS OLD.`current_rank`)
  OR (NEW.`claimed_at` IS NOT NULL AND (
    typeof(NEW.`claimed_at`) <> 'integer'
    OR NEW.`claimed_at` < COALESCE(OLD.`turn_started_at`, OLD.`created_at`)
    OR NEW.`claimed_at` > NEW.`updated_at`)))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a claim time is recorded once, inside its turn'); END;

#### trigger prize_claims_closed_coherent ON prize_claims
CREATE TRIGGER `prize_claims_closed_coherent` BEFORE UPDATE ON `prize_claims`
WHEN (NEW.`status` IN ('delivered', 'forfeited')) <> (NEW.`closed_at` IS NOT NULL)
  OR (NEW.`status` = 'contacted' AND NEW.`contacted_at` IS NULL)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent prize claim times'); END;

#### trigger prize_claims_closed_frozen ON prize_claims
CREATE TRIGGER `prize_claims_closed_frozen` BEFORE UPDATE ON `prize_claims`
WHEN OLD.`status` IN ('delivered', 'forfeited')
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: a closed prize claim can never change'); END;

#### trigger prize_claims_empty_chain_legacy_only ON prize_claims
CREATE TRIGGER `prize_claims_empty_chain_legacy_only` BEFORE INSERT ON `prize_claims`
WHEN json_valid(NEW.`candidates_json`) AND json_array_length(NEW.`candidates_json`) = 0
  AND COALESCE(CAST(json_extract(
    (SELECT `manifest_json` FROM `giveaway_commitments` WHERE `draw_id` = NEW.`draw_id`),
    '$.rules.alternates') AS INTEGER), 0) > 0
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: the prize chain is missing'); END;

#### trigger prize_claims_identity_immutable ON prize_claims
CREATE TRIGGER `prize_claims_identity_immutable` BEFORE UPDATE OF `season_id`, `draw_id`, `winner_user_id`, `prize`, `claim_deadline_at`, `created_at`, `candidates_json` ON `prize_claims`
WHEN NEW.`season_id` IS NOT OLD.`season_id` OR NEW.`draw_id` IS NOT OLD.`draw_id`
  OR NEW.`winner_user_id` IS NOT OLD.`winner_user_id` OR NEW.`prize` IS NOT OLD.`prize`
  OR NEW.`claim_deadline_at` IS NOT OLD.`claim_deadline_at` OR NEW.`created_at` IS NOT OLD.`created_at`
  OR NEW.`candidates_json` IS NOT OLD.`candidates_json`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: prize claim identity can never change'); END;

#### trigger prize_claims_insert_fresh ON prize_claims
CREATE TRIGGER `prize_claims_insert_fresh` BEFORE INSERT ON `prize_claims`
WHEN NEW.`claimed_at` IS NOT NULL
  OR (NEW.`turn_started_at` IS NOT NULL AND NEW.`turn_started_at` IS NOT NEW.`created_at`)
  OR NEW.`updated_at` IS NOT NEW.`created_at`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a prize claim starts fresh'); END;

#### trigger prize_claims_match_draw ON prize_claims
CREATE TRIGGER `prize_claims_match_draw` BEFORE INSERT ON `prize_claims`
WHEN NOT EXISTS (
    SELECT 1 FROM `giveaway_draws` d JOIN `giveaway_seasons` s ON s.`id` = d.`season_id`
    WHERE d.`draw_id` = NEW.`draw_id` AND d.`season_id` = NEW.`season_id`
      AND d.`winner_user_id` = NEW.`winner_user_id` AND s.`state` = 'WINNER_REVEALED')
  OR NEW.`current_rank` IS NOT 1 OR json_valid(NEW.`candidates_json`) = 0
  OR json_array_length(NEW.`candidates_json`) < 1 OR json_array_length(NEW.`candidates_json`) > 10
  OR json_extract(NEW.`candidates_json`, '$[0].userId') IS NOT NEW.`winner_user_id`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a prize claim must match its finalized draw and winner'); END;

#### trigger prize_claims_next_turn_fresh ON prize_claims
CREATE TRIGGER `prize_claims_next_turn_fresh` BEFORE UPDATE OF `current_rank` ON `prize_claims`
WHEN NEW.`current_rank` IS NOT OLD.`current_rank` AND (
  NEW.`turn_started_at` IS NULL OR typeof(NEW.`turn_started_at`) <> 'integer'
  OR NEW.`turn_started_at` < COALESCE(OLD.`turn_started_at`, OLD.`created_at`)
  OR NEW.`turn_started_at` < OLD.`updated_at`
  OR NEW.`turn_started_at` > NEW.`updated_at`
  OR NEW.`claimed_at` IS NOT NULL OR NEW.`contacted_at` IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: the next turn starts fresh, now'); END;

#### trigger prize_claims_no_delete ON prize_claims
CREATE TRIGGER `prize_claims_no_delete` BEFORE DELETE ON `prize_claims`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize_claims'); END;

#### trigger prize_claims_no_early_forfeit ON prize_claims
CREATE TRIGGER `prize_claims_no_early_forfeit` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN NEW.`status` = 'forfeited' AND OLD.`status` IS NOT 'forfeited'
  AND NEW.`current_rank` < json_array_length(OLD.`candidates_json`)
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: the prize still has people in its chain'); END;

#### trigger prize_claims_no_replace ON prize_claims
CREATE TRIGGER `prize_claims_no_replace` BEFORE INSERT ON `prize_claims`
WHEN EXISTS (SELECT 1 FROM `prize_claims` WHERE `season_id` = NEW.`season_id` OR `draw_id` = NEW.`draw_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: prize claims can never be replaced'); END;

#### trigger prize_claims_pending_needs_turn ON prize_claims
CREATE TRIGGER `prize_claims_pending_needs_turn` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN OLD.`status` IN ('contacted', 'claimed') AND NEW.`status` = 'pending'
  AND NEW.`current_rank` IS NOT OLD.`current_rank` + 1
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: back to pending only for the next candidate'); END;

#### trigger prize_claims_revision_step ON prize_claims
CREATE TRIGGER `prize_claims_revision_step` BEFORE UPDATE OF `revision` ON `prize_claims`
WHEN NEW.`revision` <> OLD.`revision` + 1
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: prize claim revision moves forward by one'); END;

#### trigger prize_claims_status_flow ON prize_claims
CREATE TRIGGER `prize_claims_status_flow` BEFORE UPDATE OF `status` ON `prize_claims`
WHEN NEW.`status` IS NOT OLD.`status` AND (OLD.`status` || '>' || NEW.`status`) NOT IN (
  'pending>contacted', 'pending>claimed', 'pending>delivered', 'pending>forfeited',
  'contacted>claimed', 'contacted>delivered', 'contacted>forfeited', 'contacted>pending',
  'claimed>delivered', 'claimed>forfeited', 'claimed>pending')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: forbidden prize claim transition'); END;

#### trigger prize_claims_time_forward ON prize_claims
CREATE TRIGGER `prize_claims_time_forward` BEFORE UPDATE ON `prize_claims`
WHEN typeof(NEW.`updated_at`) <> 'integer' OR NEW.`updated_at` < OLD.`updated_at`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: prize claim time cannot go back'); END;

#### trigger prize_claims_turn_forward ON prize_claims
CREATE TRIGGER `prize_claims_turn_forward` BEFORE UPDATE OF `current_rank` ON `prize_claims`
WHEN NEW.`current_rank` IS NOT OLD.`current_rank` AND (
  NEW.`current_rank` IS NOT OLD.`current_rank` + 1 OR NEW.`status` IS NOT 'pending'
  OR NEW.`current_rank` > json_array_length(OLD.`candidates_json`))
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: the prize passes to the next candidate only'); END;

#### trigger prize_claims_turn_start_with_turn ON prize_claims
CREATE TRIGGER `prize_claims_turn_start_with_turn` BEFORE UPDATE OF `turn_started_at` ON `prize_claims`
WHEN NEW.`turn_started_at` IS NOT OLD.`turn_started_at` AND NEW.`current_rank` IS OLD.`current_rank`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a turn starts only when the prize passes on'); END;

#### trigger prize_claims_valid_insert ON prize_claims
CREATE TRIGGER `prize_claims_valid_insert` BEFORE INSERT ON `prize_claims`
WHEN NEW.`status` IS NOT 'pending' OR NEW.`contacted_at` IS NOT NULL OR NEW.`closed_at` IS NOT NULL
  OR typeof(NEW.`claim_deadline_at`) <> 'integer' OR NEW.`claim_deadline_at` <= NEW.`created_at`
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a prize claim starts pending'); END;

#### trigger prize_contacts_no_delete ON prize_contacts
CREATE TRIGGER `prize_contacts_no_delete` BEFORE DELETE ON `prize_contacts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize_contacts'); END;

#### trigger prize_contacts_no_replace ON prize_contacts
CREATE TRIGGER `prize_contacts_no_replace` BEFORE INSERT ON `prize_contacts`
WHEN NEW.`id` IS NOT NULL AND EXISTS (SELECT 1 FROM `prize_contacts` WHERE `id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize contacts are immutable'); END;

#### trigger prize_contacts_no_update ON prize_contacts
CREATE TRIGGER `prize_contacts_no_update` BEFORE UPDATE ON `prize_contacts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize_contacts'); END;

#### trigger prize_contacts_valid ON prize_contacts
CREATE TRIGGER `prize_contacts_valid` BEFORE INSERT ON `prize_contacts`
WHEN NEW.`medium` NOT IN ('twitch_whisper', 'discord', 'email', 'other')
  OR typeof(NEW.`contacted_at`) <> 'integer'
  OR NOT EXISTS (SELECT 1 FROM `prize_claims` c WHERE c.`id` = NEW.`claim_id`
    AND c.`status` IN ('pending', 'contacted') AND c.`current_rank` = NEW.`rank`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: invalid prize contact'); END;

#### trigger prize_operations_no_delete ON prize_operations
CREATE TRIGGER `prize_operations_no_delete` BEFORE DELETE ON `prize_operations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize operations are immutable'); END;

#### trigger prize_operations_no_replace ON prize_operations
CREATE TRIGGER `prize_operations_no_replace` BEFORE INSERT ON `prize_operations`
WHEN EXISTS (SELECT 1 FROM `prize_operations` WHERE `op_id` = NEW.`op_id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize operations are immutable'); END;

#### trigger prize_operations_no_update ON prize_operations
CREATE TRIGGER `prize_operations_no_update` BEFORE UPDATE ON `prize_operations`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: prize operations are immutable'); END;

#### trigger quantum_bal_no_delete ON quantum_balances
CREATE TRIGGER `quantum_bal_no_delete` BEFORE DELETE ON `quantum_balances`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quantum_balances rows cannot be deleted or replaced'); END;

#### trigger quantum_bal_values_ins ON quantum_balances
CREATE TRIGGER `quantum_bal_values_ins` BEFORE INSERT ON `quantum_balances`
WHEN typeof(NEW.`giveaway_qp`) IS NOT 'integer' OR NEW.`giveaway_qp` < 0 OR NEW.`giveaway_qp` > 9007199254740991
  OR typeof(NEW.`loyalty_qp`) IS NOT 'integer' OR NEW.`loyalty_qp` < 0 OR NEW.`loyalty_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_giveaway_qp`) IS NOT 'integer' OR NEW.`lifetime_giveaway_qp` < 0 OR NEW.`lifetime_giveaway_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_loyalty_qp`) IS NOT 'integer' OR NEW.`lifetime_loyalty_qp` < 0 OR NEW.`lifetime_loyalty_qp` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: QP balances must be non-negative exact integers'); END;

#### trigger quantum_bal_values_upd ON quantum_balances
CREATE TRIGGER `quantum_bal_values_upd` BEFORE UPDATE ON `quantum_balances`
WHEN typeof(NEW.`giveaway_qp`) IS NOT 'integer' OR NEW.`giveaway_qp` < 0 OR NEW.`giveaway_qp` > 9007199254740991
  OR typeof(NEW.`loyalty_qp`) IS NOT 'integer' OR NEW.`loyalty_qp` < 0 OR NEW.`loyalty_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_giveaway_qp`) IS NOT 'integer' OR NEW.`lifetime_giveaway_qp` < 0 OR NEW.`lifetime_giveaway_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_loyalty_qp`) IS NOT 'integer' OR NEW.`lifetime_loyalty_qp` < 0 OR NEW.`lifetime_loyalty_qp` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: QP balances must be non-negative exact integers'); END;

#### trigger quantum_transactions_no_replace ON quantum_transactions
CREATE TRIGGER `quantum_transactions_no_replace` BEFORE INSERT ON `quantum_transactions`
WHEN EXISTS (SELECT 1 FROM `quantum_transactions` WHERE `id` = NEW.`id` OR `event_id` = NEW.`event_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: quantum_transactions rows can never be replaced'); END;

#### trigger quantum_tx_amount_range ON quantum_transactions
CREATE TRIGGER `quantum_tx_amount_range` BEFORE INSERT ON `quantum_transactions`
WHEN typeof(NEW.`amount`) IS NOT 'integer' OR abs(NEW.`amount`) > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: amount outside the exact integer range'); END;

#### trigger quantum_tx_no_delete ON quantum_transactions
CREATE TRIGGER `quantum_tx_no_delete` BEFORE DELETE ON `quantum_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quantum_transactions cannot be deleted'); END;

#### trigger quantum_tx_no_update ON quantum_transactions
CREATE TRIGGER `quantum_tx_no_update` BEFORE UPDATE ON `quantum_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quantum_transactions cannot be updated'); END;

#### trigger quantum_tx_values ON quantum_transactions
CREATE TRIGGER `quantum_tx_values` BEFORE INSERT ON `quantum_transactions`
WHEN typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`rule_version`) IS NOT 'integer' OR NEW.`rule_version` < 0 OR NEW.`rule_version` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ledger references must be non-negative exact integers'); END;

#### trigger quiz_live_events_in_order ON quiz_live_events
CREATE TRIGGER `quiz_live_events_in_order` BEFORE INSERT ON `quiz_live_events`
WHEN NEW.`seq` IS NOT (SELECT COUNT(*) + 1 FROM `quiz_live_events` WHERE `session_id` = NEW.`session_id`)
  OR (SELECT `status` FROM `quiz_live_sessions` WHERE `id` = NEW.`session_id`) NOT IN ('lobby', 'running')
  OR typeof(NEW.`at`) <> 'integer'
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: quiz events are appended in order to a live session'); END;

#### trigger quiz_live_events_no_delete ON quiz_live_events
CREATE TRIGGER `quiz_live_events_no_delete` BEFORE DELETE ON `quiz_live_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz events cannot be deleted'); END;

#### trigger quiz_live_events_no_replace ON quiz_live_events
CREATE TRIGGER `quiz_live_events_no_replace` BEFORE INSERT ON `quiz_live_events`
WHEN EXISTS (SELECT 1 FROM `quiz_live_events` WHERE `id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz events cannot be replaced'); END;

#### trigger quiz_live_events_no_update ON quiz_live_events
CREATE TRIGGER `quiz_live_events_no_update` BEFORE UPDATE ON `quiz_live_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz events cannot be changed'); END;

#### trigger quiz_live_sessions_coherent ON quiz_live_sessions
CREATE TRIGGER `quiz_live_sessions_coherent` BEFORE UPDATE ON `quiz_live_sessions`
WHEN NEW.`id` IS NOT OLD.`id` OR NEW.`cycle` IS NOT OLD.`cycle`
  OR (OLD.`finished_at` IS NOT NULL AND NEW.`finished_at` IS NOT OLD.`finished_at`)
  OR (OLD.`season_id` IS NOT NULL AND NEW.`season_id` IS NOT OLD.`season_id`)
  OR (NEW.`status` IN ('finished', 'rewarded') AND NEW.`finished_at` IS NULL)
  OR (NEW.`status` IS NOT 'rewarded' AND NEW.`reward_session_id` IS NOT NULL)
  OR (NEW.`status` = 'finished' AND OLD.`status` IS NOT 'finished'
      AND (SELECT `type` FROM `quiz_live_events` WHERE `session_id` = NEW.`id`
           ORDER BY `seq` DESC LIMIT 1) IS NOT 'finish')
  OR (NEW.`status` = 'abandoned' AND OLD.`status` IN ('lobby', 'running')
      AND (SELECT `type` FROM `quiz_live_events` WHERE `session_id` = NEW.`id`
           ORDER BY `seq` DESC LIMIT 1) IS NOT 'abandon')
  OR (NEW.`status` = 'rewarded' AND NOT (
      (NEW.`reward_session_id` IS NOT NULL AND NEW.`season_id` IS NOT NULL
       AND (SELECT `quiz_id` FROM `quiz_sessions` WHERE `id` = NEW.`reward_session_id`)
           IS ('live:' || NEW.`id`)
       AND (SELECT `season_id` FROM `quiz_sessions` WHERE `id` = NEW.`reward_session_id`)
           IS NEW.`season_id`)
      OR ((NEW.`mode` = 'demo' OR (NEW.`mode` = 'production' AND EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated'))) AND NEW.`reward_session_id` IS NULL AND NEW.`season_id` IS NULL
          AND EXISTS (SELECT 1 FROM quiz_wallet_rewards
                      WHERE quiz_id = 'live:' || NEW.`id`
                        AND event_id = 'quiz-live:' || NEW.`id`
                        AND completed_at = NEW.`finished_at`))))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent quiz session state'); END;

#### trigger quiz_live_sessions_frozen ON quiz_live_sessions
CREATE TRIGGER `quiz_live_sessions_frozen` BEFORE UPDATE ON `quiz_live_sessions`
WHEN NEW.`seed` IS NOT OLD.`seed` OR NEW.`rules_json` IS NOT OLD.`rules_json`
  OR NEW.`pool_json` IS NOT OLD.`pool_json` OR NEW.`mode` IS NOT OLD.`mode`
  OR NEW.`created_at` IS NOT OLD.`created_at`
  OR (OLD.`reward_session_id` IS NOT NULL AND NEW.`reward_session_id` IS NOT OLD.`reward_session_id`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a quiz session is frozen once created'); END;

#### trigger quiz_live_sessions_insert ON quiz_live_sessions
CREATE TRIGGER `quiz_live_sessions_insert` BEFORE INSERT ON `quiz_live_sessions`
WHEN EXISTS (SELECT 1 FROM `quiz_live_sessions` WHERE `id` = NEW.`id`)
  OR EXISTS (SELECT 1 FROM `quiz_live_sessions` WHERE `status` IN ('lobby', 'running'))
  OR NEW.`status` IS NOT 'lobby'
  OR NEW.`finished_at` IS NOT NULL OR NEW.`reward_session_id` IS NOT NULL
  OR NEW.`season_id` IS NOT NULL
  OR typeof(NEW.`cycle`) <> 'integer'
  OR NEW.`cycle` < (SELECT COALESCE(MAX(`cycle`), 1) FROM `quiz_live_sessions`)
  OR NEW.`cycle` > (SELECT COALESCE(MAX(`cycle`), 0) + 1 FROM `quiz_live_sessions`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: invalid new quiz session'); END;

#### trigger quiz_live_sessions_status_flow ON quiz_live_sessions
CREATE TRIGGER `quiz_live_sessions_status_flow` BEFORE UPDATE OF `status` ON `quiz_live_sessions`
WHEN NEW.`status` IS NOT OLD.`status` AND (OLD.`status` || '>' || NEW.`status`) NOT IN (
  'lobby>running', 'running>finished', 'finished>rewarded',
  'lobby>abandoned', 'running>abandoned', 'finished>abandoned')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: quiz session status'); END;

#### trigger quiz_question_usage_insert ON quiz_question_usage
CREATE TRIGGER `quiz_question_usage_insert` BEFORE INSERT ON `quiz_question_usage`
WHEN EXISTS (SELECT 1 FROM `quiz_question_usage` WHERE `id` = NEW.`id`)
  OR EXISTS (SELECT 1 FROM `quiz_question_usage`
             WHERE `session_id` = NEW.`session_id` AND `question_id` = NEW.`question_id`)
  OR NOT EXISTS (SELECT 1 FROM `quiz_questions` WHERE `id` = NEW.`question_id`)
  OR (SELECT `status` FROM `quiz_live_sessions` WHERE `id` = NEW.`session_id`) IS NOT 'lobby'
     AND (SELECT `status` FROM `quiz_live_sessions` WHERE `id` = NEW.`session_id`) IS NOT 'running'
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: question usage is recorded once, for a live quiz'); END;

#### trigger quiz_question_usage_no_change ON quiz_question_usage
CREATE TRIGGER `quiz_question_usage_no_change` BEFORE UPDATE ON `quiz_question_usage`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: question usage cannot be changed'); END;

#### trigger quiz_question_usage_no_delete ON quiz_question_usage
CREATE TRIGGER `quiz_question_usage_no_delete` BEFORE DELETE ON `quiz_question_usage`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: question usage cannot be deleted'); END;

#### trigger quiz_questions_no_delete ON quiz_questions
CREATE TRIGGER `quiz_questions_no_delete` BEFORE DELETE ON `quiz_questions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: imported questions are kept (deactivate instead)'); END;

#### trigger quiz_questions_no_replace ON quiz_questions
CREATE TRIGGER `quiz_questions_no_replace` BEFORE INSERT ON `quiz_questions`
WHEN EXISTS (SELECT 1 FROM `quiz_questions` WHERE `id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: imported questions cannot be replaced'); END;

#### trigger quiz_results_no_delete ON quiz_results
CREATE TRIGGER `quiz_results_no_delete` BEFORE DELETE ON `quiz_results`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_results cannot be deleted or replaced'); END;

#### trigger quiz_results_no_update ON quiz_results
CREATE TRIGGER `quiz_results_no_update` BEFORE UPDATE ON `quiz_results`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_results cannot be updated'); END;

#### trigger quiz_results_values ON quiz_results
CREATE TRIGGER `quiz_results_values` BEFORE INSERT ON `quiz_results`
WHEN typeof(NEW.`quiz_session_id`) IS NOT 'integer' OR NEW.`quiz_session_id` < 0 OR NEW.`quiz_session_id` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`position`) IS NOT 'integer' OR NEW.`position` < 0 OR NEW.`position` > 9007199254740991
  OR typeof(NEW.`tickets_awarded`) IS NOT 'integer' OR NEW.`tickets_awarded` < 0 OR NEW.`tickets_awarded` > 9007199254740991 OR NEW.`position` < 1
  OR typeof(NEW.`score`) IS NOT 'integer'
BEGIN SELECT RAISE(ABORT, 'RANGE: quiz results must be exact integers'); END;

#### trigger quiz_sessions_no_delete ON quiz_sessions
CREATE TRIGGER `quiz_sessions_no_delete` BEFORE DELETE ON `quiz_sessions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_sessions cannot be deleted or replaced'); END;

#### trigger quiz_sessions_no_update ON quiz_sessions
CREATE TRIGGER `quiz_sessions_no_update` BEFORE UPDATE ON `quiz_sessions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_sessions cannot be updated'); END;

#### trigger quiz_sessions_values ON quiz_sessions
CREATE TRIGGER `quiz_sessions_values` BEFORE INSERT ON `quiz_sessions`
WHEN typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`completed_at`) IS NOT 'integer' OR NEW.`completed_at` < 0 OR NEW.`completed_at` > 9007199254740991
  OR typeof(NEW.`rewarded_at`) IS NOT 'integer' OR NEW.`rewarded_at` < 0 OR NEW.`rewarded_at` > 9007199254740991
  OR typeof(NEW.`rule_version`) IS NOT 'integer' OR NEW.`rule_version` < 0 OR NEW.`rule_version` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: quiz sessions must use exact integers'); END;

#### trigger quiz_sessions_wallet_duplicate_guard ON quiz_sessions
CREATE TRIGGER quiz_sessions_wallet_duplicate_guard BEFORE INSERT ON quiz_sessions
WHEN EXISTS (SELECT 1 FROM quiz_wallet_rewards WHERE quiz_id = NEW.quiz_id OR event_id = NEW.event_id)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: duplicate quiz reward'); END;

#### trigger quiz_wallet_rewards_guard ON quiz_wallet_rewards
CREATE TRIGGER quiz_wallet_rewards_guard BEFORE INSERT ON quiz_wallet_rewards
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM quiz_wallet_rewards WHERE id = NEW.id OR quiz_id = NEW.quiz_id OR event_id = NEW.event_id)
    OR EXISTS (SELECT 1 FROM quiz_sessions WHERE quiz_id = NEW.quiz_id OR event_id = NEW.event_id)
    THEN RAISE(ABORT, 'APPEND_ONLY: duplicate quiz reward') END;
  SELECT CASE WHEN length(trim(NEW.quiz_id)) = 0 OR length(trim(NEW.event_id)) = 0
    OR typeof(NEW.completed_at) <> 'integer' OR NEW.completed_at < 0
    OR typeof(NEW.rewarded_at) <> 'integer' OR NEW.rewarded_at < 0
    OR typeof(NEW.rule_version) <> 'integer' OR NEW.rule_version < 1
    OR json_type(NEW.results_json) <> 'array'
    THEN RAISE(ABORT, 'INTEGRITY_ERROR: invalid quiz wallet reward') END;
END;

#### trigger quiz_wallet_rewards_no_delete ON quiz_wallet_rewards
CREATE TRIGGER quiz_wallet_rewards_no_delete BEFORE DELETE ON quiz_wallet_rewards
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz wallet reward'); END;

#### trigger quiz_wallet_rewards_no_update ON quiz_wallet_rewards
CREATE TRIGGER quiz_wallet_rewards_no_update BEFORE UPDATE ON quiz_wallet_rewards
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz wallet reward'); END;

#### trigger reward_rules_no_delete ON reward_rules
CREATE TRIGGER `reward_rules_no_delete` BEFORE DELETE ON `reward_rules`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: reward rule versions can never be deleted or replaced'); END;

#### trigger reward_rules_no_replace ON reward_rules
CREATE TRIGGER `reward_rules_no_replace` BEFORE INSERT ON `reward_rules`
WHEN EXISTS (SELECT 1 FROM `reward_rules` WHERE `version` = NEW.`version`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: reward_rules rows can never be replaced'); END;

#### trigger reward_rules_no_update ON reward_rules
CREATE TRIGGER `reward_rules_no_update` BEFORE UPDATE ON `reward_rules`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: reward rule versions can never change'); END;

#### trigger reward_rules_values ON reward_rules
CREATE TRIGGER `reward_rules_values` BEFORE INSERT ON `reward_rules`
WHEN typeof(NEW.`version`) IS NOT 'integer' OR NEW.`version` < 0 OR NEW.`version` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991 OR NEW.`version` < 1
  OR NEW.`version` <= COALESCE((SELECT MAX(`version`) FROM `reward_rules`), 0)
  OR CASE WHEN json_valid(NEW.`config_json`)
          THEN json_extract(NEW.`config_json`, '$.version') IS NOT NEW.`version`
          ELSE 1 END
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: reward rule versions must be new, increasing and self-consistent'); END;

#### trigger season_no_delete ON giveaway_seasons
CREATE TRIGGER `season_no_delete` BEFORE DELETE ON `giveaway_seasons`
WHEN OLD.`state` IS NOT 'DRAFT'
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: only DRAFT seasons can be deleted'); END;

#### trigger season_state_transitions ON giveaway_seasons
CREATE TRIGGER `season_state_transitions` BEFORE UPDATE OF `state` ON `giveaway_seasons`
WHEN NEW.`state` IS NOT OLD.`state` AND (OLD.`state` || '>' || NEW.`state`) NOT IN (
  'DRAFT>OPEN', 'DRAFT>CANCELLED',
  'OPEN>ENTRIES_LOCKED', 'OPEN>CANCELLED',
  'ENTRIES_LOCKED>DRAW_COMMITTED', 'ENTRIES_LOCKED>CANCELLED',
  'DRAW_COMMITTED>DRAW_FINALIZED', 'DRAW_COMMITTED>CANCELLED',
  'DRAW_FINALIZED>RACING', 'RACING>WINNER_REVEALED',
  'WINNER_REVEALED>PRIZE_PENDING', 'PRIZE_PENDING>COMPLETED')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: forbidden season transition'); END;

#### trigger season_values_ins ON giveaway_seasons
CREATE TRIGGER `season_values_ins` BEFORE INSERT ON `giveaway_seasons`
WHEN typeof(NEW.`opens_at`) IS NOT 'integer' OR NEW.`opens_at` < 0 OR NEW.`opens_at` > 9007199254740991
  OR typeof(NEW.`closes_at`) IS NOT 'integer' OR NEW.`closes_at` < 0 OR NEW.`closes_at` > 9007199254740991
  OR typeof(NEW.`draw_at`) IS NOT 'integer' OR NEW.`draw_at` < 0 OR NEW.`draw_at` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR (NEW.`locked_at` IS NOT NULL AND (typeof(NEW.`locked_at`) IS NOT 'integer' OR NEW.`locked_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: season timestamps must be exact integers'); END;

#### trigger season_values_upd ON giveaway_seasons
CREATE TRIGGER `season_values_upd` BEFORE UPDATE ON `giveaway_seasons`
WHEN typeof(NEW.`opens_at`) IS NOT 'integer' OR NEW.`opens_at` < 0 OR NEW.`opens_at` > 9007199254740991
  OR typeof(NEW.`closes_at`) IS NOT 'integer' OR NEW.`closes_at` < 0 OR NEW.`closes_at` > 9007199254740991
  OR typeof(NEW.`draw_at`) IS NOT 'integer' OR NEW.`draw_at` < 0 OR NEW.`draw_at` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR (NEW.`locked_at` IS NOT NULL AND (typeof(NEW.`locked_at`) IS NOT 'integer' OR NEW.`locked_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: season timestamps must be exact integers'); END;

#### trigger season_window_frozen ON giveaway_seasons
CREATE TRIGGER `season_window_frozen` BEFORE UPDATE OF `id`, `opens_at`, `closes_at`, `draw_at`, `timezone` ON `giveaway_seasons`
WHEN OLD.`state` IS NOT 'DRAFT'
  AND (NEW.`id` IS NOT OLD.`id` OR NEW.`opens_at` IS NOT OLD.`opens_at` OR NEW.`closes_at` IS NOT OLD.`closes_at`
       OR NEW.`draw_at` IS NOT OLD.`draw_at` OR NEW.`timezone` IS NOT OLD.`timezone`)
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: the season window is fixed once the season is published'); END;

#### trigger settings_environment_immutable ON application_settings
CREATE TRIGGER `settings_environment_immutable` BEFORE UPDATE ON `application_settings`
WHEN (OLD.`key` = 'environment' OR NEW.`key` = 'environment')
  AND (NEW.`key` IS NOT OLD.`key` OR NEW.`value_json` IS NOT OLD.`value_json`)
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: the production/demo binding can never change'); END;

#### trigger settings_environment_no_delete ON application_settings
CREATE TRIGGER `settings_environment_no_delete` BEFORE DELETE ON `application_settings`
WHEN OLD.`key` = 'environment'
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: the production/demo binding can never be removed'); END;

#### trigger settings_environment_values ON application_settings
CREATE TRIGGER `settings_environment_values` BEFORE INSERT ON `application_settings`
WHEN NEW.`key` = 'environment' AND NEW.`value_json` NOT IN ('"production"', '"demo"')
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: invalid environment binding'); END;

#### trigger subscription_events_no_delete ON subscription_events
CREATE TRIGGER `subscription_events_no_delete` BEFORE DELETE ON `subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: subscription events cannot be deleted'); END;

#### trigger subscription_events_no_replace ON subscription_events
CREATE TRIGGER `subscription_events_no_replace` BEFORE INSERT ON `subscription_events`
WHEN EXISTS (SELECT 1 FROM `subscription_events` WHERE `id` = NEW.`id` OR `event_id` = NEW.`event_id`)
  OR typeof(NEW.`at`) <> 'integer' OR typeof(NEW.`loyalty_qp`) <> 'integer' OR NEW.`loyalty_qp` < 0
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: subscription events are recorded once'); END;

#### trigger subscription_events_no_update ON subscription_events
CREATE TRIGGER `subscription_events_no_update` BEFORE UPDATE ON `subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: subscription events cannot be changed'); END;

#### trigger ticket_bal_identity_immutable ON ticket_balances
CREATE TRIGGER `ticket_bal_identity_immutable` BEFORE UPDATE OF `user_id`, `season_id` ON `ticket_balances`
WHEN NEW.`user_id` IS NOT OLD.`user_id` OR NEW.`season_id` IS NOT OLD.`season_id`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: ticket balance identity can never change'); END;

#### trigger ticket_bal_no_delete ON ticket_balances
CREATE TRIGGER `ticket_bal_no_delete` BEFORE DELETE ON `ticket_balances`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ticket_balances rows cannot be deleted'); END;

#### trigger ticket_bal_season_open_ins ON ticket_balances
CREATE TRIGGER `ticket_bal_season_open_ins` BEFORE INSERT ON `ticket_balances`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: ticket balances are frozen'); END;

#### trigger ticket_bal_season_open_upd ON ticket_balances
CREATE TRIGGER `ticket_bal_season_open_upd` BEFORE UPDATE ON `ticket_balances`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = OLD.`season_id`) IS NOT 'OPEN'
  OR (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: ticket balances are frozen'); END;

#### trigger ticket_bal_values_ins ON ticket_balances
CREATE TRIGGER `ticket_bal_values_ins` BEFORE INSERT ON `ticket_balances`
WHEN typeof(NEW.`tickets`) IS NOT 'integer' OR NEW.`tickets` < 0 OR NEW.`tickets` > 9007199254740991
  OR typeof(NEW.`loyalty_bonus_tickets`) IS NOT 'integer' OR NEW.`loyalty_bonus_tickets` < 0 OR NEW.`loyalty_bonus_tickets` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ticket balances must be non-negative exact integers'); END;

#### trigger ticket_bal_values_upd ON ticket_balances
CREATE TRIGGER `ticket_bal_values_upd` BEFORE UPDATE ON `ticket_balances`
WHEN typeof(NEW.`tickets`) IS NOT 'integer' OR NEW.`tickets` < 0 OR NEW.`tickets` > 9007199254740991
  OR typeof(NEW.`loyalty_bonus_tickets`) IS NOT 'integer' OR NEW.`loyalty_bonus_tickets` < 0 OR NEW.`loyalty_bonus_tickets` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ticket balances must be non-negative exact integers'); END;

#### trigger ticket_transactions_no_replace ON ticket_transactions
CREATE TRIGGER `ticket_transactions_no_replace` BEFORE INSERT ON `ticket_transactions`
WHEN EXISTS (SELECT 1 FROM `ticket_transactions` WHERE `id` = NEW.`id` OR `event_id` = NEW.`event_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: ticket_transactions rows can never be replaced'); END;

#### trigger ticket_tx_amount_range ON ticket_transactions
CREATE TRIGGER `ticket_tx_amount_range` BEFORE INSERT ON `ticket_transactions`
WHEN typeof(NEW.`amount`) IS NOT 'integer' OR abs(NEW.`amount`) > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: amount outside the exact integer range'); END;

#### trigger ticket_tx_inside_window ON ticket_transactions
CREATE TRIGGER `ticket_tx_inside_window` BEFORE INSERT ON `ticket_transactions`
-- (Non-integer times are refused by `ticket_tx_values` with its own error.)
WHEN typeof(NEW.`created_at`) = 'integer' AND (
  NEW.`created_at` < (SELECT `opens_at` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`)
  OR NEW.`created_at` >= (SELECT `closes_at` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`))
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: tickets change only inside the season entry window'); END;

#### trigger ticket_tx_no_delete ON ticket_transactions
CREATE TRIGGER `ticket_tx_no_delete` BEFORE DELETE ON `ticket_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ticket_transactions cannot be deleted'); END;

#### trigger ticket_tx_no_update ON ticket_transactions
CREATE TRIGGER `ticket_tx_no_update` BEFORE UPDATE ON `ticket_transactions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: ticket_transactions cannot be updated'); END;

#### trigger ticket_tx_season_open ON ticket_transactions
CREATE TRIGGER `ticket_tx_season_open` BEFORE INSERT ON `ticket_transactions`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: tickets can only change while the season is OPEN'); END;

#### trigger ticket_tx_values ON ticket_transactions
CREATE TRIGGER `ticket_tx_values` BEFORE INSERT ON `ticket_transactions`
WHEN typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ledger references must be non-negative exact integers'); END;

#### trigger twitch_event_receipts_no_delete ON twitch_event_receipts
CREATE TRIGGER `twitch_event_receipts_no_delete` BEFORE DELETE ON `twitch_event_receipts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: twitch_event_receipts'); END;

#### trigger twitch_event_receipts_no_replace ON twitch_event_receipts
CREATE TRIGGER `twitch_event_receipts_no_replace` BEFORE INSERT ON `twitch_event_receipts`
WHEN EXISTS (SELECT 1 FROM `twitch_event_receipts` WHERE `message_id` = NEW.`message_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: twitch_event_receipts rows can never be replaced'); END;

#### trigger twitch_event_receipts_no_update ON twitch_event_receipts
CREATE TRIGGER `twitch_event_receipts_no_update` BEFORE UPDATE ON `twitch_event_receipts`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: twitch_event_receipts'); END;

#### trigger twitch_event_receipts_valid ON twitch_event_receipts
CREATE TRIGGER `twitch_event_receipts_valid` BEFORE INSERT ON `twitch_event_receipts`
WHEN NEW.`outcome` NOT IN ('applied', 'paused', 'ignored', 'demo')
  OR typeof(NEW.`sent_at`) <> 'integer' OR typeof(NEW.`received_at`) <> 'integer'
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: invalid twitch event receipt'); END;

#### trigger users_no_delete ON users
CREATE TRIGGER `users_no_delete` BEFORE DELETE ON `users`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: users are anonymized, never deleted or replaced'); END;

#### trigger users_no_replace ON users
CREATE TRIGGER `users_no_replace` BEFORE INSERT ON `users`
WHEN EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`id` OR `twitch_user_id` = NEW.`twitch_user_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: users rows can never be replaced'); END;

#### trigger users_twitch_id_immutable ON users
CREATE TRIGGER `users_twitch_id_immutable` BEFORE UPDATE OF `twitch_user_id` ON `users`
WHEN NEW.`twitch_user_id` IS NOT OLD.`twitch_user_id`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: twitch_user_id can never change'); END;

#### trigger users_values_ins ON users
CREATE TRIGGER `users_values_ins` BEFORE INSERT ON `users`
WHEN typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR NEW.`is_follower` NOT IN (0, 1) OR typeof(NEW.`is_follower`) IS NOT 'integer'
  OR (NEW.`anonymized_at` IS NOT NULL AND (typeof(NEW.`anonymized_at`) IS NOT 'integer' OR NEW.`anonymized_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: invalid user values'); END;

#### trigger users_values_upd ON users
CREATE TRIGGER `users_values_upd` BEFORE UPDATE ON `users`
WHEN typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR NEW.`is_follower` NOT IN (0, 1) OR typeof(NEW.`is_follower`) IS NOT 'integer'
  OR (NEW.`anonymized_at` IS NOT NULL AND (typeof(NEW.`anonymized_at`) IS NOT 'integer' OR NEW.`anonymized_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: invalid user values'); END;

#### trigger wallet_keep_combined_qp ON reward_rules
CREATE TRIGGER wallet_keep_combined_qp BEFORE INSERT ON reward_rules
WHEN EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated')
 AND CASE WHEN json_valid(NEW.config_json)
     THEN json_type(NEW.config_json, '$.tickets.unifiedQp') IS NOT 'true'
       OR json_type(NEW.config_json, '$.tickets.loyaltyBonus.enabled') IS NOT 'false'
     ELSE 0 END
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: wallet requires unified QP'); END;

#### trigger wallet_no_legacy_commitment ON giveaway_commitments
CREATE TRIGGER wallet_no_legacy_commitment BEFORE INSERT ON giveaway_commitments
WHEN EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated')
 AND (NEW.environment IS NOT 'production' OR json_extract(NEW.manifest_json, '$.rules.version') IS NOT '6')
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: wallet rules required'); END;

#### trigger wallet_no_legacy_credit ON ticket_transactions
CREATE TRIGGER wallet_no_legacy_credit BEFORE INSERT ON ticket_transactions
WHEN EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated')
 AND (NEW.source <> 'wallet_participation' OR NOT EXISTS (
   SELECT 1 FROM giveaway_commitments WHERE season_id = NEW.season_id
     AND environment = 'production' AND json_extract(manifest_json, '$.rules.version') = '6'))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: expected a wallet reservation'); END;

#### trigger wallet_tx_guard ON ticket_wallet_transactions
CREATE TRIGGER wallet_tx_guard BEFORE INSERT ON ticket_wallet_transactions
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM ticket_wallet_transactions WHERE id = NEW.id OR event_id = NEW.event_id)
    THEN RAISE(ABORT, 'APPEND_ONLY: wallet duplicate') END;
  SELECT CASE WHEN typeof(NEW.amount) <> 'integer' OR NEW.amount NOT BETWEEN -9007199254740991 AND 9007199254740991
    OR NEW.amount = 0 OR typeof(NEW.created_at) <> 'integer' OR NEW.created_at NOT BETWEEN 0 AND 9007199254740991
    OR length(trim(NEW.event_id)) = 0 OR length(trim(NEW.source)) = 0 OR length(trim(NEW.actor)) = 0
    THEN RAISE(ABORT, 'INTEGRITY_ERROR: invalid wallet transaction') END;
  SELECT CASE WHEN COALESCE((SELECT SUM(amount) FROM ticket_wallet_transactions WHERE user_id = NEW.user_id), 0)
    + NEW.amount NOT BETWEEN 0 AND 9007199254740991
    THEN RAISE(ABORT, 'INTEGRITY_ERROR: wallet balance outside range') END;
END;

#### trigger wallet_tx_no_delete ON ticket_wallet_transactions
CREATE TRIGGER wallet_tx_no_delete BEFORE DELETE ON ticket_wallet_transactions
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: wallet'); END;

#### trigger wallet_tx_no_update ON ticket_wallet_transactions
CREATE TRIGGER wallet_tx_no_update BEFORE UPDATE ON ticket_wallet_transactions
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: wallet'); END;
