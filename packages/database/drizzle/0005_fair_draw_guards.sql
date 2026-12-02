-- QR-005 fair draw guards: every draw record is immutable, and each kind of record
-- can only be written in the matching season state (ADR-0005 state ordering).
CREATE TRIGGER `giveaway_commitments_no_update` BEFORE UPDATE ON `giveaway_commitments`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: commitments are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_commitments_no_delete` BEFORE DELETE ON `giveaway_commitments`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: commitments are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_commitments_only_open` BEFORE INSERT ON `giveaway_commitments`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'OPEN'
BEGIN SELECT RAISE(ABORT, 'SEASON_NOT_OPEN: commit before the entry cutoff'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_snapshots_no_update` BEFORE UPDATE ON `giveaway_snapshots`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshots are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_snapshots_no_delete` BEFORE DELETE ON `giveaway_snapshots`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshots are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_snapshots_only_locked` BEFORE INSERT ON `giveaway_snapshots`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'ENTRIES_LOCKED'
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: snapshot only at entry lock'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_entries_no_update` BEFORE UPDATE ON `giveaway_snapshot_entries`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshot entries are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_entries_no_delete` BEFORE DELETE ON `giveaway_snapshot_entries`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: snapshot entries are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_entries_only_locked` BEFORE INSERT ON `giveaway_snapshot_entries`
WHEN (SELECT s.`state` FROM `giveaway_seasons` s JOIN `giveaway_commitments` c ON c.`season_id` = s.`id` WHERE c.`draw_id` = NEW.`draw_id`) IS NOT 'ENTRIES_LOCKED'
  OR EXISTS (SELECT 1 FROM `giveaway_snapshots` WHERE `draw_id` = NEW.`draw_id`)
BEGIN SELECT RAISE(ABORT, 'SEASON_LOCKED: snapshot entries only while capturing the snapshot'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_publications_no_update` BEFORE UPDATE ON `giveaway_publications`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publications are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_publications_no_delete` BEFORE DELETE ON `giveaway_publications`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: publications are immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_draws_no_update` BEFORE UPDATE ON `giveaway_draws`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: the official result is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_draws_no_delete` BEFORE DELETE ON `giveaway_draws`
BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY: the official result is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER `giveaway_draws_only_committed` BEFORE INSERT ON `giveaway_draws`
WHEN (SELECT `state` FROM `giveaway_seasons` WHERE `id` = NEW.`season_id`) IS NOT 'DRAW_COMMITTED'
BEGIN SELECT RAISE(ABORT, 'INVALID_STATE_TRANSITION: draw only after DRAW_COMMITTED'); END;
