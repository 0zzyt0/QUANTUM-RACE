ALTER TABLE `quiz_live_sessions` ADD `cycle` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- QR-028 review Q4: INSERT OR REPLACE deletes the old row without firing the
-- delete triggers (recursive_triggers is OFF), so every insert refuses to
-- collide with an existing row.
CREATE TRIGGER `quiz_live_events_no_replace` BEFORE INSERT ON `quiz_live_events`
WHEN EXISTS (SELECT 1 FROM `quiz_live_events` WHERE `id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz events cannot be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_questions_no_replace` BEFORE INSERT ON `quiz_questions`
WHEN EXISTS (SELECT 1 FROM `quiz_questions` WHERE `id` = NEW.`id`)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: imported questions cannot be replaced'); END;
--> statement-breakpoint
-- Usage rows: never replaced, only for an existing question and a live session.
CREATE TRIGGER `quiz_question_usage_insert` BEFORE INSERT ON `quiz_question_usage`
WHEN EXISTS (SELECT 1 FROM `quiz_question_usage` WHERE `id` = NEW.`id`)
  OR EXISTS (SELECT 1 FROM `quiz_question_usage`
             WHERE `session_id` = NEW.`session_id` AND `question_id` = NEW.`question_id`)
  OR NOT EXISTS (SELECT 1 FROM `quiz_questions` WHERE `id` = NEW.`question_id`)
  OR (SELECT `status` FROM `quiz_live_sessions` WHERE `id` = NEW.`session_id`) IS NOT 'lobby'
     AND (SELECT `status` FROM `quiz_live_sessions` WHERE `id` = NEW.`session_id`) IS NOT 'running'
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: question usage is recorded once, for a live quiz'); END;
--> statement-breakpoint
-- A session is born in the lobby, never replaces another one, and only one
-- quiz can be played at a time. Cycles never go back and grow one at a time.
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
--> statement-breakpoint
-- Coherent terminal states: id and cycle never change; a finished quiz keeps
-- its end time; "finished" needs the finish event, "abandoned" (while live) the
-- abandon event; "rewarded" needs the matching reward record and season.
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
  OR (NEW.`status` = 'rewarded' AND (
      NEW.`reward_session_id` IS NULL OR NEW.`season_id` IS NULL
      OR (SELECT `quiz_id` FROM `quiz_sessions` WHERE `id` = NEW.`reward_session_id`)
         IS NOT ('live:' || NEW.`id`)
      OR (SELECT `season_id` FROM `quiz_sessions` WHERE `id` = NEW.`reward_session_id`)
         IS NOT NEW.`season_id`))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent quiz session state'); END;
