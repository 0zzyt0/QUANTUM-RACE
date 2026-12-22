-- SUIT 0027 (ADR-0023 §10, SQP-049): giveaways with `!registrar`.
-- * `suit_giveaways`: one row per giveaway. Its state moves only forward:
--   open → closed → drawn | no_winner, and open | closed → cancelled.
--   At most one giveaway is open or closed at a time.
-- * `suit_giveaway_entries` (append-only): one row per accepted `!registrar`.
--   A monthly entry links its own Ticket debit; a public entry is free,
--   weight 1, once per viewer.
-- * `suit_giveaway_results` (append-only): the one terminal draw outcome.
-- Ticket debits and refunds live in the v1 `ticket_wallet_transactions`
-- (sources `suit_giveaway_entry` / `suit_giveaway_refund`).
CREATE TABLE `suit_giveaways` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`is_public` integer NOT NULL,
	`state` text NOT NULL,
	`prize_label` text NOT NULL,
	`opens_at` integer NOT NULL,
	`closes_at` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`cancel_reason` text,
	CONSTRAINT "suit_giveaway_id" CHECK(length(trim("id")) > 0 AND length("id") <= 64),
	CONSTRAINT "suit_giveaway_name" CHECK(length(trim("name")) BETWEEN 1 AND 80),
	CONSTRAINT "suit_giveaway_prize" CHECK(length(trim("prize_label")) BETWEEN 1 AND 120),
	CONSTRAINT "suit_giveaway_public" CHECK("is_public" IN (0, 1)),
	CONSTRAINT "suit_giveaway_state" CHECK("state" IN ('open', 'closed', 'drawn', 'cancelled', 'no_winner')),
	CONSTRAINT "suit_giveaway_times" CHECK(typeof("opens_at") = 'integer' AND typeof("closes_at") = 'integer'
		AND "opens_at" >= 0 AND "closes_at" > "opens_at" AND "closes_at" <= 9007199254740991),
	CONSTRAINT "suit_giveaway_cancel" CHECK(("state" = 'cancelled') = ("cancel_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suit_giveaway_one_active` ON `suit_giveaways` ((1)) WHERE `state` IN ('open', 'closed');
--> statement-breakpoint
CREATE TRIGGER `suit_giveaway_no_delete` BEFORE DELETE ON `suit_giveaways`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: suit_giveaways cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `suit_giveaway_starts_open` BEFORE INSERT ON `suit_giveaways`
WHEN NEW.`state` <> 'open'
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a giveaway starts open'); END;
--> statement-breakpoint
-- Only the state, its reason, the closing time (closing early) and updated_at change.
CREATE TRIGGER `suit_giveaway_transitions` BEFORE UPDATE ON `suit_giveaways`
WHEN NEW.`id` IS NOT OLD.`id` OR NEW.`name` IS NOT OLD.`name` OR NEW.`is_public` IS NOT OLD.`is_public`
  OR NEW.`prize_label` IS NOT OLD.`prize_label` OR NEW.`opens_at` IS NOT OLD.`opens_at`
  OR NEW.`created_by` IS NOT OLD.`created_by` OR NEW.`created_at` IS NOT OLD.`created_at`
  OR (NEW.`closes_at` IS NOT OLD.`closes_at` AND NOT (OLD.`state` = 'open' AND NEW.`state` = 'closed' AND NEW.`closes_at` < OLD.`closes_at`))
  OR NOT ((OLD.`state` = 'open' AND NEW.`state` IN ('closed', 'cancelled'))
       OR (OLD.`state` = 'closed' AND NEW.`state` IN ('drawn', 'no_winner', 'cancelled')))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: invalid giveaway transition'); END;
--> statement-breakpoint
-- A result exists exactly when the giveaway ended in a draw.
CREATE TRIGGER `suit_giveaway_result_first` BEFORE UPDATE OF `state` ON `suit_giveaways`
WHEN NEW.`state` IN ('drawn', 'no_winner') AND NOT EXISTS (
  SELECT 1 FROM `suit_giveaway_results` WHERE `giveaway_id` = NEW.`id` AND `outcome` = NEW.`state`)
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: a drawn giveaway needs its result'); END;
--> statement-breakpoint
CREATE TABLE `suit_giveaway_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`giveaway_id` text NOT NULL REFERENCES `suit_giveaways`(`id`),
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`kind` text NOT NULL,
	`weight` integer NOT NULL,
	`ticket_event_id` text,
	`created_at` integer NOT NULL,
	CONSTRAINT "suit_entry_event" CHECK(length(trim("event_id")) > 0),
	CONSTRAINT "suit_entry_kind" CHECK("kind" IN ('tickets', 'free')),
	CONSTRAINT "suit_entry_weight" CHECK(typeof("weight") = 'integer' AND "weight" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "suit_entry_link" CHECK(("kind" = 'tickets') = ("ticket_event_id" IS NOT NULL)),
	CONSTRAINT "suit_entry_free_weight" CHECK("kind" <> 'free' OR "weight" = 1),
	CONSTRAINT "suit_entry_time" CHECK(typeof("created_at") = 'integer' AND "created_at" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suit_entry_event_uq` ON `suit_giveaway_entries` (`event_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `suit_entry_ticket_uq` ON `suit_giveaway_entries` (`ticket_event_id`) WHERE `ticket_event_id` IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `suit_entry_free_once` ON `suit_giveaway_entries` (`giveaway_id`, `user_id`) WHERE `kind` = 'free';
--> statement-breakpoint
CREATE INDEX `suit_entry_giveaway_idx` ON `suit_giveaway_entries` (`giveaway_id`, `user_id`);
--> statement-breakpoint
CREATE TRIGGER `suit_entry_no_update` BEFORE UPDATE ON `suit_giveaway_entries`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: suit_giveaway_entries cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `suit_entry_no_delete` BEFORE DELETE ON `suit_giveaway_entries`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: suit_giveaway_entries cannot be deleted'); END;
--> statement-breakpoint
-- Entries only while open; the kind matches the giveaway; a ticket entry
-- needs its debit (same user, same amount) already in the wallet ledger.
CREATE TRIGGER `suit_entry_guard` BEFORE INSERT ON `suit_giveaway_entries`
BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM `suit_giveaways` g WHERE g.`id` = NEW.`giveaway_id` AND g.`state` = 'open'
      AND NEW.`created_at` < g.`closes_at` AND g.`is_public` = (NEW.`kind` = 'free'))
    THEN RAISE(ABORT, 'INTEGRITY_ERROR: giveaway not open for this entry') END;
  SELECT CASE WHEN NEW.`kind` = 'tickets' AND NOT EXISTS (SELECT 1 FROM `ticket_wallet_transactions` t
      WHERE t.`event_id` = NEW.`ticket_event_id` AND t.`user_id` = NEW.`user_id`
        AND t.`amount` = -NEW.`weight` AND t.`source` = 'suit_giveaway_entry')
    THEN RAISE(ABORT, 'INTEGRITY_ERROR: ticket entry without its debit') END;
END;
--> statement-breakpoint
CREATE TABLE `suit_giveaway_results` (
	`giveaway_id` text PRIMARY KEY NOT NULL REFERENCES `suit_giveaways`(`id`),
	`outcome` text NOT NULL,
	`winner_user_id` integer REFERENCES `users`(`id`),
	`winner_weight` integer,
	`total_weight` integer NOT NULL,
	`participant_count` integer NOT NULL,
	`excluded_count` integer NOT NULL,
	`roll` integer,
	`entries_sha256` text,
	`algorithm` text NOT NULL,
	`rng` text NOT NULL,
	`actor` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "suit_result_outcome" CHECK("outcome" IN ('drawn', 'no_winner')),
	CONSTRAINT "suit_result_shape" CHECK(
		("outcome" = 'drawn' AND "winner_user_id" IS NOT NULL AND "roll" BETWEEN 0 AND "total_weight" - 1
			AND "winner_weight" BETWEEN 1 AND "total_weight" AND length("entries_sha256") = 64 AND "participant_count" >= 1)
		OR ("outcome" = 'no_winner' AND "winner_user_id" IS NULL AND "roll" IS NULL AND "winner_weight" IS NULL
			AND "total_weight" = 0 AND "participant_count" = 0)),
	CONSTRAINT "suit_result_counts" CHECK("excluded_count" >= 0 AND "total_weight" >= 0),
	CONSTRAINT "suit_result_algo" CHECK("algorithm" = 'weighted-v1' AND "rng" = 'os')
);
--> statement-breakpoint
CREATE TRIGGER `suit_result_no_update` BEFORE UPDATE ON `suit_giveaway_results`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: suit_giveaway_results cannot be updated'); END;
--> statement-breakpoint
CREATE TRIGGER `suit_result_no_delete` BEFORE DELETE ON `suit_giveaway_results`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: suit_giveaway_results cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `suit_result_needs_closed` BEFORE INSERT ON `suit_giveaway_results`
WHEN NOT EXISTS (SELECT 1 FROM `suit_giveaways` WHERE `id` = NEW.`giveaway_id` AND `state` = 'closed')
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: only a closed giveaway is drawn'); END;
--> statement-breakpoint
-- A cancelled giveaway has no result and every ticket entry refunded once
-- (the refunds are written first, in the same transaction).
CREATE TRIGGER `suit_giveaway_cancel_refunds` BEFORE UPDATE OF `state` ON `suit_giveaways`
WHEN NEW.`state` = 'cancelled' AND EXISTS (
  SELECT 1 FROM `suit_giveaway_entries` e WHERE e.`giveaway_id` = NEW.`id` AND e.`kind` = 'tickets'
    AND NOT EXISTS (SELECT 1 FROM `ticket_wallet_transactions` t
      WHERE t.`event_id` = 'refund:' || e.`ticket_event_id` AND t.`user_id` = e.`user_id`
        AND t.`amount` = e.`weight` AND t.`source` = 'suit_giveaway_refund'))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: cancel needs every ticket refunded'); END;
