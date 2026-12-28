ALTER TABLE cash_openings ADD COLUMN shift INTEGER NOT NULL DEFAULT 1;
ALTER TABLE cash_closings ADD COLUMN shift INTEGER NOT NULL DEFAULT 1;
DROP INDEX cash_openings_day_location_id_key;
DROP INDEX cash_closings_day_location_id_key;
CREATE UNIQUE INDEX cash_openings_day_location_id_shift_key ON cash_openings(day, location_id, shift);
CREATE UNIQUE INDEX cash_closings_day_location_id_shift_key ON cash_closings(day, location_id, shift);
ALTER TABLE orders ADD COLUMN cash_opening_id TEXT REFERENCES cash_openings(id) ON DELETE SET NULL ON UPDATE CASCADE;
CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY,
  opening_id TEXT NOT NULL REFERENCES cash_openings(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('SUPPLY', 'WITHDRAWAL')),
  amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX cash_movements_opening_id_idx ON cash_movements(opening_id);
