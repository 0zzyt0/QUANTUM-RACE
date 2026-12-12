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
      OR ((NEW.`mode` = 'demo' OR (NEW.`mode` = 'production' AND EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated'))) AND NEW.`reward_session_id` IS NULL AND NEW.`season_id` IS NULL
          AND EXISTS (SELECT 1 FROM quiz_wallet_rewards
                      WHERE quiz_id = 'live:' || NEW.`id`
                        AND event_id = 'quiz-live:' || NEW.`id`
                        AND completed_at = NEW.`finished_at`))))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: incoherent quiz session state'); END;

--> statement-breakpoint
CREATE UNIQUE INDEX wallet_activation_once ON audit_logs(action) WHERE action = 'wallet.production_activated';
--> statement-breakpoint
CREATE TRIGGER wallet_no_legacy_credit BEFORE INSERT ON ticket_transactions
WHEN EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated')
 AND (NEW.source <> 'wallet_participation' OR NOT EXISTS (
   SELECT 1 FROM giveaway_commitments WHERE season_id = NEW.season_id
     AND environment = 'production' AND json_extract(manifest_json, '$.rules.version') = '6'))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: expected a wallet reservation'); END;
--> statement-breakpoint
CREATE TRIGGER wallet_no_legacy_commitment BEFORE INSERT ON giveaway_commitments
WHEN EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated')
 AND (NEW.environment IS NOT 'production' OR json_extract(NEW.manifest_json, '$.rules.version') IS NOT '6')
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: wallet rules required'); END;
--> statement-breakpoint
CREATE TRIGGER wallet_keep_combined_qp BEFORE INSERT ON reward_rules
WHEN EXISTS (SELECT 1 FROM audit_logs WHERE action = 'wallet.production_activated')
 AND CASE WHEN json_valid(NEW.config_json)
     THEN json_type(NEW.config_json, '$.tickets.unifiedQp') IS NOT 'true'
       OR json_type(NEW.config_json, '$.tickets.loyaltyBonus.enabled') IS NOT 'false'
     ELSE 0 END
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: wallet requires unified QP'); END;
