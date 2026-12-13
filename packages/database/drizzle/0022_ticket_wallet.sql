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
--> statement-breakpoint
CREATE UNIQUE INDEX `wallet_tx_event_uq` ON `ticket_wallet_transactions` (`event_id`);
--> statement-breakpoint
CREATE INDEX `wallet_tx_user_idx` ON `ticket_wallet_transactions` (`user_id`);
--> statement-breakpoint
CREATE TRIGGER wallet_tx_no_update BEFORE UPDATE ON ticket_wallet_transactions
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: wallet'); END;
--> statement-breakpoint
CREATE TRIGGER wallet_tx_no_delete BEFORE DELETE ON ticket_wallet_transactions
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: wallet'); END;
--> statement-breakpoint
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
