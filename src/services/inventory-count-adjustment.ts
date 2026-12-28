import type { Prisma } from "@prisma/client";
import { ConflictError } from "@/lib/errors";

/** Caller holds the inventory-count row lock. Apply every difference or roll them all back. */
export async function applyCountDifferences(
  tx: Prisma.TransactionClient,
  id: string,
  locationId: string,
) {
  const expected = await tx.inventoryCountItem.count({
    where: { inventoryCountId: id, divergence: { not: 0 } },
  });
  if (!expected) return 0;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('stock:'||${locationId}||':'||v.variant_id,0))
    FROM (SELECT variant_id FROM inventory_count_items WHERE inventory_count_id=${id} AND divergence<>0 ORDER BY variant_id COLLATE "C") v`;
  const changed =
    await tx.$executeRaw`UPDATE stock_positions sp SET quantity=i.counted_qty,updated_at=now()
    FROM inventory_count_items i WHERE i.inventory_count_id=${id} AND i.divergence<>0 AND i.variant_id=sp.variant_id
    AND sp.location_id=${locationId} AND sp.quantity=i.expected_qty AND sp.updated_at=i.position_version AND i.counted_qty>=sp.reserved_qty`;
  if (changed !== expected)
    throw new ConflictError(
      "Saldo alterado ou reservado. Abra nova contagem antes de ajustar.",
    );
  await tx.$executeRaw`INSERT INTO stock_movements (id,variant_id,from_location_id,to_location_id,quantity,reason,reference_type,reference_id)
    SELECT gen_random_uuid()::text,variant_id,CASE WHEN divergence<0 THEN ${locationId}::text END,
      CASE WHEN divergence>0 THEN ${locationId}::text END,abs(divergence),'ADJUSTMENT','InventoryCount',${id}
    FROM inventory_count_items WHERE inventory_count_id=${id} AND divergence<>0 ORDER BY variant_id`;
  return changed;
}
