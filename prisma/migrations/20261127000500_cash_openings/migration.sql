CREATE TABLE "cash_openings" (
    "id" TEXT PRIMARY KEY,
    "day" TEXT NOT NULL,
    "location_id" TEXT NOT NULL REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "actor_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL CHECK ("amount" >= 0),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "cash_openings_day_location_id_key" ON "cash_openings"("day", "location_id");
