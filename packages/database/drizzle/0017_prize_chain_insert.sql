-- QR-051 (ChatGPT QR-050 review, A4 residual): the prize chain is valid when
-- the claim is created, not only when it changes. On insert the chain must be:
--   * ranks 1..n in order, n = min(1 + published reserves, participants);
--   * the first person = the draw's winner (already checked by 0009);
--   * every person a participant of that draw's frozen snapshot;
--   * nobody twice.
-- The exact QR-ALT-V1 order is recomputed by the app on every prize action
-- (assertChainMatchesDraw); SQLite cannot rerun the selection itself.
CREATE TRIGGER `prize_claims_chain_on_insert` BEFORE INSERT ON `prize_claims`
WHEN json_valid(NEW.`candidates_json`) AND json_array_length(NEW.`candidates_json`) > 0 AND (
  json_array_length(NEW.`candidates_json`) IS NOT MIN(
    1 + COALESCE(CAST(json_extract(
      (SELECT `manifest_json` FROM `giveaway_commitments` WHERE `draw_id` = NEW.`draw_id`),
      '$.rules.alternates') AS INTEGER), 0),
    COALESCE((SELECT `participant_count` FROM `giveaway_snapshots` WHERE `draw_id` = NEW.`draw_id`), 0))
  OR EXISTS (
    SELECT 1 FROM json_each(NEW.`candidates_json`) j
    WHERE json_extract(j.`value`, '$.rank') IS NOT j.`key` + 1
      OR NOT EXISTS (
        SELECT 1 FROM `giveaway_snapshot_entries` e
        WHERE e.`draw_id` = NEW.`draw_id`
          AND e.`user_id` = json_extract(j.`value`, '$.userId')
          AND e.`name` = json_extract(j.`value`, '$.name')))
  OR (SELECT COUNT(DISTINCT json_extract(j.`value`, '$.userId')) FROM json_each(NEW.`candidates_json`) j)
    IS NOT json_array_length(NEW.`candidates_json`))
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: the prize chain must match the draw'); END;
--> statement-breakpoint
-- An empty chain only for legacy draws that published no reserves.
CREATE TRIGGER `prize_claims_empty_chain_legacy_only` BEFORE INSERT ON `prize_claims`
WHEN json_valid(NEW.`candidates_json`) AND json_array_length(NEW.`candidates_json`) = 0
  AND COALESCE(CAST(json_extract(
    (SELECT `manifest_json` FROM `giveaway_commitments` WHERE `draw_id` = NEW.`draw_id`),
    '$.rules.alternates') AS INTEGER), 0) > 0
BEGIN SELECT RAISE(ABORT, 'INTEGRITY_ERROR: the prize chain is missing'); END;
