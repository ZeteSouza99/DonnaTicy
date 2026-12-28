BEGIN;
ALTER TABLE "automation_triggers" ADD COLUMN "last_evaluated_at" TIMESTAMP(3);
ALTER TABLE "financial_entries" ADD COLUMN "invoice_id" TEXT;
ALTER TABLE "invoices" ADD COLUMN "access_key" TEXT;
ALTER TABLE "financial_entries" ADD CONSTRAINT "financial_entries_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "financial_entries_invoice_id_key" ON "financial_entries"("invoice_id");
CREATE UNIQUE INDEX "invoices_access_key_key" ON "invoices"("access_key");
CREATE INDEX "invoices_supplier_name_number_idx" ON "invoices"("supplier_name", "number");
CREATE UNIQUE INDEX "invoices_supplier_id_series_number_key" ON "invoices"("supplier_id", "series", "number");
DROP INDEX "invoices_number_supplier_name_key";
-- Match historical numbers with left padding without scanning every invoice from a supplier.
CREATE INDEX "invoices_normalized_number_idx" ON "invoices"
  ((ltrim(regexp_replace(number, '[^0-9]', '', 'g'), '0')));
-- Preserve the previous uniqueness guarantee for headers without a series.
CREATE UNIQUE INDEX "invoices_legacy_number_key" ON "invoices"("number", "supplier_name") WHERE "series" IS NULL;

-- Link only the unambiguous historical expense. Never change historical amounts or dates.
WITH candidates AS (
  SELECT i.id AS invoice_id, min(f.id) AS expense_id
  FROM invoices i JOIN financial_entries f ON f.document_number = i.number
  WHERE i.supplier_name = 'Entrada manual' AND i.number LIKE 'ENT-%'
    AND f.type = 'EXPENSE' AND f.document_type = 'INVOICE' AND f.deleted_at IS NULL
  GROUP BY i.id HAVING count(*) = 1
)
UPDATE financial_entries f SET invoice_id = c.invoice_id FROM candidates c WHERE f.id = c.expense_id;
-- Cover balance increases from every writer, including the first position in a new store.
CREATE FUNCTION check_active_stock_variant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.variant_id = OLD.variant_id AND NEW.quantity <= OLD.quantity
     AND NEW.reserved_qty <= OLD.reserved_qty THEN RETURN NEW; END IF;
  IF NEW.quantity > 0 OR NEW.reserved_qty > 0 THEN
    PERFORM v.id FROM product_variants v JOIN products p ON p.id = v.product_id
      WHERE v.id = NEW.variant_id AND v.deleted_at IS NULL AND p.deleted_at IS NULL FOR SHARE OF p, v;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto ou variante arquivado.' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_active_variant BEFORE INSERT OR UPDATE OF quantity, reserved_qty, variant_id
  ON stock_positions FOR EACH ROW EXECUTE FUNCTION check_active_stock_variant();
COMMIT;
