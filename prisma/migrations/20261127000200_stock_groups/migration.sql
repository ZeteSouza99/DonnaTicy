BEGIN;
CREATE TYPE "StockGroup" AS ENUM ('APPAREL', 'SUPPLEMENT', 'OTHER');
ALTER TABLE categories ADD COLUMN stock_group "StockGroup" NOT NULL DEFAULT 'OTHER';
UPDATE categories SET stock_group = 'APPAREL'
WHERE slug IN ('bermuda', 'blusa', 'casaco', 'conjunto', 'legging', 'macacao', 'regata', 'short', 'short-saia', 'top', 'vestido');
UPDATE categories SET stock_group = 'SUPPLEMENT' WHERE slug = 'suplementos';
COMMIT;
