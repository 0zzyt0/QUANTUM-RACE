-- QR-030 (re-review of PR #1): close the remaining SQLite integrity gaps.
--
-- 1. Storage type: INTEGER affinity silently accepts REAL values such as 1.5, so
--    every amount, balance, counter and timestamp must be typeof() 'integer' and
--    inside the exact JavaScript range. Cached balances and lifetime counters must
--    also be non-negative.
-- 2. REPLACE bypass: `INSERT OR REPLACE` deletes the conflicting row without firing
--    DELETE triggers unless PRAGMA recursive_triggers is ON. The connection now
--    enables it (connection.ts) AND the tables below refuse duplicate-key inserts
--    or deletes directly, so the protection does not depend on a pragma alone.
-- 3. Reward-rule versions and the production/demo binding are immutable.
--
-- Existing databases holding invalid historical values fail closed on open
-- (assertStoredValues in connection.ts); this migration does not rewrite history.

DROP TRIGGER `quantum_bal_range_ins`;
--> statement-breakpoint
DROP TRIGGER `quantum_bal_range_upd`;
--> statement-breakpoint
DROP TRIGGER `ticket_bal_range_ins`;
--> statement-breakpoint
DROP TRIGGER `ticket_bal_range_upd`;
--> statement-breakpoint
CREATE TRIGGER `quantum_bal_values_ins` BEFORE INSERT ON `quantum_balances`
WHEN typeof(NEW.`giveaway_qp`) IS NOT 'integer' OR NEW.`giveaway_qp` < 0 OR NEW.`giveaway_qp` > 9007199254740991
  OR typeof(NEW.`loyalty_qp`) IS NOT 'integer' OR NEW.`loyalty_qp` < 0 OR NEW.`loyalty_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_giveaway_qp`) IS NOT 'integer' OR NEW.`lifetime_giveaway_qp` < 0 OR NEW.`lifetime_giveaway_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_loyalty_qp`) IS NOT 'integer' OR NEW.`lifetime_loyalty_qp` < 0 OR NEW.`lifetime_loyalty_qp` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: QP balances must be non-negative exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_values_ins` BEFORE INSERT ON `ticket_balances`
WHEN typeof(NEW.`tickets`) IS NOT 'integer' OR NEW.`tickets` < 0 OR NEW.`tickets` > 9007199254740991
  OR typeof(NEW.`loyalty_bonus_tickets`) IS NOT 'integer' OR NEW.`loyalty_bonus_tickets` < 0 OR NEW.`loyalty_bonus_tickets` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ticket balances must be non-negative exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `quantum_bal_values_upd` BEFORE UPDATE ON `quantum_balances`
WHEN typeof(NEW.`giveaway_qp`) IS NOT 'integer' OR NEW.`giveaway_qp` < 0 OR NEW.`giveaway_qp` > 9007199254740991
  OR typeof(NEW.`loyalty_qp`) IS NOT 'integer' OR NEW.`loyalty_qp` < 0 OR NEW.`loyalty_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_giveaway_qp`) IS NOT 'integer' OR NEW.`lifetime_giveaway_qp` < 0 OR NEW.`lifetime_giveaway_qp` > 9007199254740991
  OR typeof(NEW.`lifetime_loyalty_qp`) IS NOT 'integer' OR NEW.`lifetime_loyalty_qp` < 0 OR NEW.`lifetime_loyalty_qp` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: QP balances must be non-negative exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_bal_values_upd` BEFORE UPDATE ON `ticket_balances`
WHEN typeof(NEW.`tickets`) IS NOT 'integer' OR NEW.`tickets` < 0 OR NEW.`tickets` > 9007199254740991
  OR typeof(NEW.`loyalty_bonus_tickets`) IS NOT 'integer' OR NEW.`loyalty_bonus_tickets` < 0 OR NEW.`loyalty_bonus_tickets` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ticket balances must be non-negative exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `quantum_bal_no_delete` BEFORE DELETE ON `quantum_balances`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quantum_balances rows cannot be deleted or replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `quantum_tx_values` BEFORE INSERT ON `quantum_transactions`
WHEN typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`rule_version`) IS NOT 'integer' OR NEW.`rule_version` < 0 OR NEW.`rule_version` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ledger references must be non-negative exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_tx_values` BEFORE INSERT ON `ticket_transactions`
WHEN typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: ledger references must be non-negative exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `quantum_transactions_no_replace` BEFORE INSERT ON `quantum_transactions`
WHEN EXISTS (SELECT 1 FROM `quantum_transactions` WHERE `id` = NEW.`id` OR `event_id` = NEW.`event_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: quantum_transactions rows can never be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `ticket_transactions_no_replace` BEFORE INSERT ON `ticket_transactions`
WHEN EXISTS (SELECT 1 FROM `ticket_transactions` WHERE `id` = NEW.`id` OR `event_id` = NEW.`event_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: ticket_transactions rows can never be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_logs_no_replace` BEFORE INSERT ON `audit_logs`
WHEN EXISTS (SELECT 1 FROM `audit_logs` WHERE `id` = NEW.`id` OR `hash` = NEW.`hash`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: audit_logs rows can never be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `reward_rules_no_replace` BEFORE INSERT ON `reward_rules`
WHEN EXISTS (SELECT 1 FROM `reward_rules` WHERE `version` = NEW.`version`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: reward_rules rows can never be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `users_no_replace` BEFORE INSERT ON `users`
WHEN EXISTS (SELECT 1 FROM `users` WHERE `id` = NEW.`id` OR `twitch_user_id` = NEW.`twitch_user_id`)
BEGIN SELECT RAISE(ABORT, 'DUPLICATE_KEY: users rows can never be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_logs_values` BEFORE INSERT ON `audit_logs`
WHEN typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: audit timestamps must be exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `users_no_delete` BEFORE DELETE ON `users`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: users are anonymized, never deleted or replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `users_values_ins` BEFORE INSERT ON `users`
WHEN typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR NEW.`is_follower` NOT IN (0, 1) OR typeof(NEW.`is_follower`) IS NOT 'integer'
  OR (NEW.`anonymized_at` IS NOT NULL AND (typeof(NEW.`anonymized_at`) IS NOT 'integer' OR NEW.`anonymized_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: invalid user values'); END;
--> statement-breakpoint
CREATE TRIGGER `users_values_upd` BEFORE UPDATE ON `users`
WHEN typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR NEW.`is_follower` NOT IN (0, 1) OR typeof(NEW.`is_follower`) IS NOT 'integer'
  OR (NEW.`anonymized_at` IS NOT NULL AND (typeof(NEW.`anonymized_at`) IS NOT 'integer' OR NEW.`anonymized_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: invalid user values'); END;
--> statement-breakpoint
CREATE TRIGGER `reward_rules_values` BEFORE INSERT ON `reward_rules`
WHEN typeof(NEW.`version`) IS NOT 'integer' OR NEW.`version` < 0 OR NEW.`version` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991 OR NEW.`version` < 1
  OR NEW.`version` <= COALESCE((SELECT MAX(`version`) FROM `reward_rules`), 0)
  OR CASE WHEN json_valid(NEW.`config_json`)
          THEN json_extract(NEW.`config_json`, '$.version') IS NOT NEW.`version`
          ELSE 1 END
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: reward rule versions must be new, increasing and self-consistent'); END;
--> statement-breakpoint
CREATE TRIGGER `reward_rules_no_update` BEFORE UPDATE ON `reward_rules`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: reward rule versions can never change'); END;
--> statement-breakpoint
CREATE TRIGGER `reward_rules_no_delete` BEFORE DELETE ON `reward_rules`
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: reward rule versions can never be deleted or replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `settings_environment_immutable` BEFORE UPDATE ON `application_settings`
WHEN (OLD.`key` = 'environment' OR NEW.`key` = 'environment')
  AND (NEW.`key` IS NOT OLD.`key` OR NEW.`value_json` IS NOT OLD.`value_json`)
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: the production/demo binding can never change'); END;
--> statement-breakpoint
CREATE TRIGGER `settings_environment_no_delete` BEFORE DELETE ON `application_settings`
WHEN OLD.`key` = 'environment'
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: the production/demo binding can never be removed'); END;
--> statement-breakpoint
CREATE TRIGGER `settings_environment_values` BEFORE INSERT ON `application_settings`
WHEN NEW.`key` = 'environment' AND NEW.`value_json` NOT IN ('"production"', '"demo"')
BEGIN SELECT RAISE(ABORT, 'IMMUTABLE: invalid environment binding'); END;
--> statement-breakpoint
CREATE TRIGGER `season_values_ins` BEFORE INSERT ON `giveaway_seasons`
WHEN typeof(NEW.`opens_at`) IS NOT 'integer' OR NEW.`opens_at` < 0 OR NEW.`opens_at` > 9007199254740991
  OR typeof(NEW.`closes_at`) IS NOT 'integer' OR NEW.`closes_at` < 0 OR NEW.`closes_at` > 9007199254740991
  OR typeof(NEW.`draw_at`) IS NOT 'integer' OR NEW.`draw_at` < 0 OR NEW.`draw_at` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR (NEW.`locked_at` IS NOT NULL AND (typeof(NEW.`locked_at`) IS NOT 'integer' OR NEW.`locked_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: season timestamps must be exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `season_values_upd` BEFORE UPDATE ON `giveaway_seasons`
WHEN typeof(NEW.`opens_at`) IS NOT 'integer' OR NEW.`opens_at` < 0 OR NEW.`opens_at` > 9007199254740991
  OR typeof(NEW.`closes_at`) IS NOT 'integer' OR NEW.`closes_at` < 0 OR NEW.`closes_at` > 9007199254740991
  OR typeof(NEW.`draw_at`) IS NOT 'integer' OR NEW.`draw_at` < 0 OR NEW.`draw_at` > 9007199254740991
  OR typeof(NEW.`created_at`) IS NOT 'integer' OR NEW.`created_at` < 0 OR NEW.`created_at` > 9007199254740991
  OR typeof(NEW.`updated_at`) IS NOT 'integer' OR NEW.`updated_at` < 0 OR NEW.`updated_at` > 9007199254740991
  OR (NEW.`locked_at` IS NOT NULL AND (typeof(NEW.`locked_at`) IS NOT 'integer' OR NEW.`locked_at` < 0))
BEGIN SELECT RAISE(ABORT, 'RANGE: season timestamps must be exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_results_values` BEFORE INSERT ON `quiz_results`
WHEN typeof(NEW.`quiz_session_id`) IS NOT 'integer' OR NEW.`quiz_session_id` < 0 OR NEW.`quiz_session_id` > 9007199254740991
  OR typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`position`) IS NOT 'integer' OR NEW.`position` < 0 OR NEW.`position` > 9007199254740991
  OR typeof(NEW.`tickets_awarded`) IS NOT 'integer' OR NEW.`tickets_awarded` < 0 OR NEW.`tickets_awarded` > 9007199254740991 OR NEW.`position` < 1
  OR typeof(NEW.`score`) IS NOT 'integer'
BEGIN SELECT RAISE(ABORT, 'RANGE: quiz results must be exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_sessions_values` BEFORE INSERT ON `quiz_sessions`
WHEN typeof(NEW.`season_id`) IS NOT 'integer' OR NEW.`season_id` < 0 OR NEW.`season_id` > 9007199254740991
  OR typeof(NEW.`completed_at`) IS NOT 'integer' OR NEW.`completed_at` < 0 OR NEW.`completed_at` > 9007199254740991
  OR typeof(NEW.`rewarded_at`) IS NOT 'integer' OR NEW.`rewarded_at` < 0 OR NEW.`rewarded_at` > 9007199254740991
  OR typeof(NEW.`rule_version`) IS NOT 'integer' OR NEW.`rule_version` < 0 OR NEW.`rule_version` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: quiz sessions must use exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_results_no_update` BEFORE UPDATE ON `quiz_results`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_results cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_results_no_delete` BEFORE DELETE ON `quiz_results`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_results cannot be deleted or replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_sessions_no_update` BEFORE UPDATE ON `quiz_sessions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_sessions cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `quiz_sessions_no_delete` BEFORE DELETE ON `quiz_sessions`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz_sessions cannot be deleted or replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `gift_sub_values` BEFORE INSERT ON `gift_subscription_events`
WHEN typeof(NEW.`quantity`) IS NOT 'integer' OR NEW.`quantity` < 0 OR NEW.`quantity` > 9007199254740991
  OR typeof(NEW.`loyalty_qp_awarded`) IS NOT 'integer' OR NEW.`loyalty_qp_awarded` < 0 OR NEW.`loyalty_qp_awarded` > 9007199254740991
  OR typeof(NEW.`rule_version`) IS NOT 'integer' OR NEW.`rule_version` < 0 OR NEW.`rule_version` > 9007199254740991
  OR typeof(NEW.`received_at`) IS NOT 'integer' OR NEW.`received_at` < 0 OR NEW.`received_at` > 9007199254740991
BEGIN SELECT RAISE(ABORT, 'RANGE: gift events must use exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `presence_values` BEFORE INSERT ON `presence_intervals`
WHEN typeof(NEW.`user_id`) IS NOT 'integer' OR NEW.`user_id` < 0 OR NEW.`user_id` > 9007199254740991
  OR typeof(NEW.`started_at`) IS NOT 'integer' OR NEW.`started_at` < 0 OR NEW.`started_at` > 9007199254740991
  OR typeof(NEW.`ended_at`) IS NOT 'integer' OR NEW.`ended_at` < 0 OR NEW.`ended_at` > 9007199254740991
  OR typeof(NEW.`minutes`) IS NOT 'integer' OR NEW.`minutes` < 0 OR NEW.`minutes` > 9007199254740991 OR NEW.`ended_at` < NEW.`started_at`
BEGIN SELECT RAISE(ABORT, 'RANGE: presence intervals must use exact integers'); END;
--> statement-breakpoint
CREATE TRIGGER `gift_subscription_events_no_update` BEFORE UPDATE ON `gift_subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: gift_subscription_events cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `gift_subscription_events_no_delete` BEFORE DELETE ON `gift_subscription_events`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: gift_subscription_events cannot be deleted or replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `presence_intervals_no_update` BEFORE UPDATE ON `presence_intervals`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: presence_intervals cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `presence_intervals_no_delete` BEFORE DELETE ON `presence_intervals`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: presence_intervals cannot be deleted or replaced'); END;
--> statement-breakpoint
-- QR-031: the published entry window (opening, cutoff, draw date, timezone) is
-- fixed as soon as a season leaves DRAFT, so a cutoff that viewers and the draw
-- commitment rely on can never move while the season is OPEN.
DROP TRIGGER `season_window_frozen`;
--> statement-breakpoint
CREATE TRIGGER `season_window_frozen` BEFORE UPDATE OF `id`, `opens_at`, `closes_at`, `draw_at`, `timezone` ON `giveaway_seasons`
WHEN OLD.`state` IS NOT 'DRAFT'
  AND (NEW.`id` IS NOT OLD.`id` OR NEW.`opens_at` IS NOT OLD.`opens_at` OR NEW.`closes_at` IS NOT OLD.`closes_at`
       OR NEW.`draw_at` IS NOT OLD.`draw_at` OR NEW.`timezone` IS NOT OLD.`timezone`)
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: the season window is fixed once the season is published'); END;
