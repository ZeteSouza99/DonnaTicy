BEGIN;
ALTER TABLE cash_openings ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cash_closings ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
DROP INDEX cash_closings_day_location_id_shift_key;
CREATE UNIQUE INDEX cash_closings_day_location_id_shift_revision_key
  ON cash_closings(day, location_id, shift, revision);
COMMIT;
