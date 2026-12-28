BEGIN;
ALTER TABLE "products" ADD COLUMN "online_visible" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "online_description" TEXT;
ALTER TABLE "orders" ADD COLUMN "public_token" TEXT,
  ADD COLUMN "pix_reported_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "orders_public_token_key" ON "orders"("public_token");

CREATE TABLE "product_photos" (
  "id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "color_id" TEXT,
  "large" BYTEA NOT NULL,
  "small" BYTEA NOT NULL,
  "credit" TEXT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_photos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_photos_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "product_photos_color_id_fkey" FOREIGN KEY ("color_id") REFERENCES "colors"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "product_photos_product_id_sort_order_idx" ON "product_photos"("product_id", "sort_order");

CREATE TABLE "print_jobs" (
  "id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "sent_at" TIMESTAMP(3),
  "printed_at" TIMESTAMP(3),
  "error" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "print_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "print_jobs_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "print_jobs_order_id_key" ON "print_jobs"("order_id");
CREATE INDEX "print_jobs_status_created_at_idx" ON "print_jobs"("status", "created_at");
COMMIT;
