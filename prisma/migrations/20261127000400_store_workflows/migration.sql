BEGIN;
-- AlterTable
ALTER TABLE "inventory_counts" ADD COLUMN     "applied_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "inventory_count_items" ADD COLUMN     "position_version" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "financial_entries" ADD COLUMN     "installment" INTEGER,
ADD COLUMN     "source_invoice_id" TEXT;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "billing_schedule" JSONB;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "previous_unit_cost" DECIMAL(12,4);

-- CreateTable
CREATE TABLE "stock_lots" (
    "id" TEXT NOT NULL,
    "variant_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "expires_on" DATE NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "stock_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lot_allocations" (
    "id" TEXT NOT NULL,
    "movement_id" TEXT NOT NULL,
    "lot_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "lot_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_closings" (
    "id" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "expected" JSONB NOT NULL,
    "counted" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_restocks" (
    "id" TEXT NOT NULL,
    "variant_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "received" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_restocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_lots_expires_on_idx" ON "stock_lots"("expires_on");

-- CreateIndex
CREATE UNIQUE INDEX "stock_lots_variant_id_location_id_code_expires_on_key" ON "stock_lots"("variant_id", "location_id", "code", "expires_on");

-- CreateIndex
CREATE UNIQUE INDEX "lot_allocations_movement_id_lot_id_key" ON "lot_allocations"("movement_id", "lot_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_closings_day_location_id_key" ON "cash_closings"("day", "location_id");

-- CreateIndex
CREATE INDEX "retail_restocks_variant_id_location_id_status_idx" ON "retail_restocks"("variant_id", "location_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "financial_entries_source_invoice_id_installment_key" ON "financial_entries"("source_invoice_id", "installment");

-- AddForeignKey
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_allocations" ADD CONSTRAINT "lot_allocations_movement_id_fkey" FOREIGN KEY ("movement_id") REFERENCES "stock_movements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_allocations" ADD CONSTRAINT "lot_allocations_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "stock_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_restocks" ADD CONSTRAINT "retail_restocks_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_restocks" ADD CONSTRAINT "retail_restocks_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_restocks" ADD CONSTRAINT "retail_restocks_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_entries" ADD CONSTRAINT "financial_entries_source_invoice_id_fkey" FOREIGN KEY ("source_invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE stock_lots ADD CHECK (quantity >= 0);
ALTER TABLE retail_restocks ADD CHECK (quantity > 0 AND received BETWEEN 0 AND quantity AND status IN ('DRAFT','ORDERED','RECEIVED','CANCELLED'));
CREATE FUNCTION stock_lot_movement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE remaining integer := NEW.quantity; part integer; r record;
BEGIN
  IF NEW.from_location_id IS NOT NULL THEN
    FOR r IN SELECT id,quantity FROM stock_lots WHERE variant_id=NEW.variant_id AND location_id=NEW.from_location_id AND quantity>0
      AND (NEW.reason::text <> 'SALE' OR expires_on >= ((NEW.created_at AT TIME ZONE 'UTC') AT TIME ZONE coalesce(nullif(current_setting('donnaticy.store_timezone',true),''),'America/Manaus'))::date)
      ORDER BY expires_on,code,id FOR UPDATE LOOP
      EXIT WHEN remaining=0;
      part:=least(r.quantity,remaining);
      UPDATE stock_lots SET quantity=quantity-part WHERE id=r.id;
      INSERT INTO lot_allocations(id,movement_id,lot_id,quantity) VALUES (gen_random_uuid()::text,NEW.id,r.id,part);
      remaining:=remaining-part;
    END LOOP;
    IF (SELECT coalesce(sum(quantity),0) FROM stock_lots WHERE variant_id=NEW.variant_id AND location_id=NEW.from_location_id)>
       (SELECT quantity FROM stock_positions WHERE variant_id=NEW.variant_id AND location_id=NEW.from_location_id) THEN
       RAISE EXCEPTION 'Saldo disponível insuficiente fora dos lotes vencidos.';
    END IF;
  ELSIF NEW.reference_type='Order' AND NEW.reason::text='ADJUSTMENT' AND NEW.to_location_id IS NOT NULL THEN
    FOR r IN SELECT a.lot_id,sum(a.quantity)::int AS qty FROM lot_allocations a JOIN stock_movements m ON m.id=a.movement_id
      WHERE m.reference_id=NEW.reference_id AND m.reference_type='Order' AND m.reason::text='SALE' AND m.variant_id=NEW.variant_id
        AND m.from_location_id=NEW.to_location_id GROUP BY a.lot_id ORDER BY a.lot_id LOOP
      part:=least(r.qty,remaining); EXIT WHEN part=0;
      UPDATE stock_lots SET quantity=quantity+part WHERE id=r.lot_id;
      INSERT INTO lot_allocations(id,movement_id,lot_id,quantity) VALUES (gen_random_uuid()::text,NEW.id,r.lot_id,-part);
      remaining:=remaining-part;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_lot_trace AFTER INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION stock_lot_movement();
COMMIT;
