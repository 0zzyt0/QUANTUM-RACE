-- QR-051 review (ledger cutoff invariant): every ticket change of a season
-- happens at an event time inside its published entry window,
-- opens_at <= created_at < closes_at, on every write path (redemption, QUIZ!,
-- coin/community events, manual corrections, carry-over). Together with
-- `ticket_tx_season_open` (season must be OPEN) a restart between the cutoff
-- and the lock, a delayed message or a late correction can never add or remove
-- tickets for a draw after its cutoff. Delayed messages are judged by their
-- send time (chat) or Twitch event time (EventSub), never by processing time.
CREATE TRIGGER `ticket_tx_inside_window` BEFORE INSERT ON `ticket_transactions`
-- (Non-integer times are refused by `ticket_tx_values` with its own error.)
WHEN typeof(NEW.`created_at`) = 'integer' AND (
  NEW.`created_at` < (SELECT `opens_at` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`)
  OR NEW.`created_at` >= (SELECT `closes_at` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`))
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: tickets change only inside the season entry window'); END;
