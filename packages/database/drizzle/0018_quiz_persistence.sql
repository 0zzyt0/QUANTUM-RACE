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
--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_live_events_seq_uq` ON `quiz_live_events` (`session_id`,`seq`);--> statement-breakpoint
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
	`reward_session_id` integer,
	FOREIGN KEY (`season_id`) REFERENCES `giveaway_seasons`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reward_session_id`) REFERENCES `quiz_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quiz_live_status" CHECK("quiz_live_sessions"."status" IN ('lobby', 'running', 'finished', 'rewarded', 'abandoned')),
	CONSTRAINT "quiz_live_mode" CHECK("quiz_live_sessions"."mode" IN ('production', 'demo'))
);
--> statement-breakpoint
CREATE INDEX `quiz_live_status_idx` ON `quiz_live_sessions` (`status`);--> statement-breakpoint
CREATE TABLE `quiz_question_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`question_id` text NOT NULL,
	`session_id` text NOT NULL,
	`used_at` integer NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `quiz_questions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`session_id`) REFERENCES `quiz_live_sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_usage_session_question_uq` ON `quiz_question_usage` (`session_id`,`question_id`);--> statement-breakpoint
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
--> statement-breakpoint
CREATE INDEX `quiz_questions_active_idx` ON `quiz_questions` (`active`,`difficulty`);--> statement-breakpoint
-- QR-028: what happened in a live quiz is append-only.
CREATE TRIGGER `quiz_live_events_no_update` BEFORE UPDATE ON `quiz_live_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz events cannot be changed'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_live_events_no_delete` BEFORE DELETE ON `quiz_live_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz events cannot be deleted'); END;
--> statement-breakpoint
-- Events are numbered 1, 2, 3 … per session, only while it is being played.
CREATE TRIGGER `quiz_live_events_in_order` BEFORE INSERT ON `quiz_live_events`
WHEN NEW.`seq` IS NOT (SELECT COUNT(*) + 1 FROM `quiz_live_events` WHERE `session_id` = NEW.`session_id`)
  OR (SELECT `status` FROM `quiz_live_sessions` WHERE `id` = NEW.`session_id`) NOT IN ('lobby', 'running')
  OR typeof(NEW.`at`) <> 'integer'
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: quiz events are appended in order to a live session'); END;
--> statement-breakpoint
-- The seed, rules, pool and mode of a session never change.
CREATE TRIGGER `quiz_live_sessions_frozen` BEFORE UPDATE ON `quiz_live_sessions`
WHEN NEW.`seed` IS NOT OLD.`seed` OR NEW.`rules_json` IS NOT OLD.`rules_json`
  OR NEW.`pool_json` IS NOT OLD.`pool_json` OR NEW.`mode` IS NOT OLD.`mode`
  OR NEW.`created_at` IS NOT OLD.`created_at`
  OR (OLD.`reward_session_id` IS NOT NULL AND NEW.`reward_session_id` IS NOT OLD.`reward_session_id`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a quiz session is frozen once created'); END;
--> statement-breakpoint
-- Status only moves forward: lobby → running → finished → rewarded; abandon from lobby/running/finished.
CREATE TRIGGER `quiz_live_sessions_status_flow` BEFORE UPDATE OF `status` ON `quiz_live_sessions`
WHEN NEW.`status` IS NOT OLD.`status` AND (OLD.`status` || '>' || NEW.`status`) NOT IN (
  'lobby>running', 'running>finished', 'finished>rewarded',
  'lobby>abandoned', 'running>abandoned', 'finished>abandoned')
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: quiz session status'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_question_usage_no_change` BEFORE UPDATE ON `quiz_question_usage`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: question usage cannot be changed'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_question_usage_no_delete` BEFORE DELETE ON `quiz_question_usage`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: question usage cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_questions_no_delete` BEFORE DELETE ON `quiz_questions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: imported questions are kept (deactivate instead)'); END;
