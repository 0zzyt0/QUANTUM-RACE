CREATE TABLE quiz_wallet_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  quiz_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  rewarded_at INTEGER NOT NULL,
  rule_version INTEGER NOT NULL,
  results_json TEXT NOT NULL CHECK (json_valid(results_json))
);
--> statement-breakpoint
CREATE UNIQUE INDEX quiz_wallet_rewards_quiz_id_uq ON quiz_wallet_rewards (quiz_id);
--> statement-breakpoint
CREATE UNIQUE INDEX quiz_wallet_rewards_event_id_uq ON quiz_wallet_rewards (event_id);
--> statement-breakpoint
CREATE TRIGGER quiz_wallet_rewards_no_update BEFORE UPDATE ON quiz_wallet_rewards
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz wallet reward'); END;
--> statement-breakpoint
CREATE TRIGGER quiz_wallet_rewards_no_delete BEFORE DELETE ON quiz_wallet_rewards
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: quiz wallet reward'); END;
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TRIGGER quiz_sessions_wallet_duplicate_guard BEFORE INSERT ON quiz_sessions
WHEN EXISTS (SELECT 1 FROM quiz_wallet_rewards WHERE quiz_id = NEW.quiz_id OR event_id = NEW.event_id)
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: duplicate quiz reward'); END;
