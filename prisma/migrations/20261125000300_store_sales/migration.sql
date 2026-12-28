BEGIN;
ALTER TABLE orders ADD COLUMN pay_on_delivery boolean NOT NULL DEFAULT false;
LOCK TABLE locations, stock_positions, orders, users, cost_centers IN SHARE ROW EXCLUSIVE MODE;
-- A consolidação relocaliza saldos históricos, inclusive de variantes arquivadas.
-- O bloqueio exclusivo dura até o commit: nenhuma escrita externa observa o gatilho suspenso.
LOCK TABLE stock_positions IN ACCESS EXCLUSIVE MODE;
CREATE TEMP TABLE migration_stock_before ON COMMIT DROP AS
SELECT variant_id, sum(quantity) AS physical, sum(reserved_qty) AS reserved
FROM stock_positions GROUP BY variant_id;
ALTER TABLE stock_positions DISABLE TRIGGER stock_active_variant;
DO $$
DECLARE shop text;
BEGIN
  IF (SELECT count(*) FROM locations WHERE type='STORE' AND is_active AND deleted_at IS NULL)>1 THEN
    RAISE EXCEPTION 'Há várias lojas ativas. Identifique a loja definitiva antes da migração.';
  END IF;
  SELECT id INTO shop FROM locations WHERE type='STORE' AND is_active AND deleted_at IS NULL;
  IF shop IS NULL THEN
    shop := gen_random_uuid()::text;
    INSERT INTO locations(id,name,code,type,updated_at) VALUES(shop,'Loja','LOJA-' || left(shop,8),'STORE',now());
  END IF;
  IF shop IS NOT NULL THEN
    INSERT INTO stock_positions(id,variant_id,location_id,quantity,reserved_qty,min_stock,safety_stock,max_stock,updated_at)
      SELECT gen_random_uuid()::text,variant_id,shop,sum(quantity),sum(reserved_qty),sum(min_stock),sum(safety_stock),sum(max_stock),now()
      FROM stock_positions WHERE location_id<>shop GROUP BY variant_id
      ON CONFLICT (variant_id,location_id) DO UPDATE SET
        quantity=stock_positions.quantity+excluded.quantity, reserved_qty=stock_positions.reserved_qty+excluded.reserved_qty,
        min_stock=stock_positions.min_stock+excluded.min_stock,safety_stock=stock_positions.safety_stock+excluded.safety_stock,
        max_stock=stock_positions.max_stock+excluded.max_stock, updated_at=now();
    DELETE FROM stock_positions WHERE location_id<>shop;
    UPDATE orders SET location_id=shop WHERE location_id IS DISTINCT FROM shop;
    UPDATE users SET location_id=shop WHERE location_id IS DISTINCT FROM shop;
    UPDATE financial_entries SET location_id=shop WHERE location_id IS NOT NULL AND location_id<>shop;
    UPDATE cost_centers SET location_id=shop,type='STORE', deleted_at=CASE WHEN type='WAREHOUSE' THEN coalesce(deleted_at,now()) ELSE deleted_at END, is_active=CASE WHEN type='WAREHOUSE' THEN false ELSE is_active END WHERE type='WAREHOUSE' OR (location_id IS NOT NULL AND location_id<>shop);
    UPDATE cost_centers SET deleted_at=now(), is_active=false WHERE code='CC-CD' AND deleted_at IS NULL;
    UPDATE stock_reservations SET location_id=shop WHERE location_id<>shop;
    UPDATE locations SET is_active=false, deleted_at=coalesce(deleted_at,now()) WHERE id<>shop;
  END IF;
END $$;
ALTER TABLE stock_positions ENABLE TRIGGER stock_active_variant;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM migration_stock_before b
    FULL JOIN (SELECT variant_id, sum(quantity) AS physical, sum(reserved_qty) AS reserved
               FROM stock_positions GROUP BY variant_id) a USING (variant_id)
    WHERE b.physical IS DISTINCT FROM a.physical OR b.reserved IS DISTINCT FROM a.reserved
  ) THEN
    RAISE EXCEPTION 'Consolidação divergente por variante; migração revertida.';
  END IF;
END $$;
ALTER TABLE locations ADD CONSTRAINT active_location_is_store CHECK (NOT is_active OR deleted_at IS NOT NULL OR type='STORE');
CREATE UNIQUE INDEX single_operating_store ON locations(type) WHERE is_active AND deleted_at IS NULL;
-- Preserve historical movement endpoints. New quantities and operations belong to the active shop.
CREATE FUNCTION require_operating_store() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM locations WHERE id=NEW.location_id AND type='STORE' AND is_active AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Local fora da loja ativa.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['stock_positions','orders','cost_centers','inventory_counts','stock_reservations','receiving_orders','financial_entries','exchanges'] LOOP
    EXECUTE format('CREATE TRIGGER single_shop_write BEFORE INSERT OR UPDATE OF location_id ON %I FOR EACH ROW EXECUTE FUNCTION require_operating_store()',relation_name);
  END LOOP;
END $$;
COMMIT;
