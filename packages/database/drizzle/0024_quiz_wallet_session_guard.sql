DROP TRIGGER `quiz_live_sessions_coherent`;
--> statement-breakpoint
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
      OR (NEW.`mode` = 'demo' AND NEW.`reward_session_id` IS NULL AND NEW.`season_id` IS NULL
          AND EXISTS (SELECT 1 FROM quiz_wallet_rewards
                      WHERE quiz_id = 'live:' || NEW.`id`
                        AND event_id = 'quiz-live:' || NEW.`id`
                        AND completed_at = NEW.`finished_at`))))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent quiz session state'); END;
