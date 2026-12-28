ALTER TABLE "categories" ADD COLUMN "simple_by_default" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "products" ADD COLUMN "simple" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sale_unit" TEXT NOT NULL DEFAULT 'UN';
CREATE TABLE "receipt_packages" (
  "supplier_document" TEXT NOT NULL, "code" TEXT NOT NULL,
  "unit" TEXT NOT NULL, "description" TEXT NOT NULL,
  "factor" INTEGER NOT NULL CHECK ("factor" > 0), "variant_id" TEXT NOT NULL,
  CONSTRAINT "receipt_packages_pkey" PRIMARY KEY ("supplier_document","code","unit","description"),
  CONSTRAINT "receipt_packages_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
