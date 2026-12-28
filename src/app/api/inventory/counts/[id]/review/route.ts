import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth";
import { ConflictError, ValidationError, handleApiError } from "@/lib/errors";
import { applyCountDifferences } from "@/services/inventory-count-adjustment";
import { createAuditLogTx } from "@/lib/audit";
import { runIdempotent } from "@/services/idempotency-service";
import { z } from "@/lib/zod";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requirePermission(request, "inventory", "write");
    const { id } = await params;
    const data = z
      .discriminatedUnion("action", [
        z.object({
          action: z.literal("scan"),
          code: z.string().trim().min(1),
          quantity: z.number().int().positive().max(100000),
        }),
        z.object({ action: z.literal("finish"), zeroUncounted: z.boolean() }),
        z.object({ action: z.literal("apply") }),
      ])
      .parse(await request.json());
    const key = request.headers.get("Idempotency-Key");
    if (!key) throw new ValidationError("Identifique a operação.");
    const result = await runIdempotent(
      session.sub,
      "count-review",
      key,
      { id, ...data },
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM inventory_counts WHERE id=${id} FOR UPDATE`;
        const count = await tx.inventoryCount.findUniqueOrThrow({
          where: { id },
        });
        if (count.appliedAt) throw new ConflictError("Contagem já aplicada.");
        if (data.action === "scan") {
          if (count.completedAt) throw new ConflictError("Contagem encerrada.");
          const v =
            (await tx.productVariant.findFirst({
              where: { barcode: data.code, deletedAt: null },
            })) ??
            (await tx.productVariant.findFirst({
              where: {
                sku: { equals: data.code, mode: "insensitive" },
                deletedAt: null,
              },
            }));
          if (!v) throw new ValidationError("Código desconhecido.");
          const item = await tx.inventoryCountItem.findUnique({
            where: {
              inventoryCountId_variantId: {
                inventoryCountId: id,
                variantId: v.id,
              },
            },
          });
          if (!item) throw new ValidationError("SKU fora desta contagem.");
          const qty = (item.countedQty ?? 0) + data.quantity;
          await tx.inventoryCountItem.update({
            where: { id: item.id },
            data: { countedQty: qty, divergence: qty - item.expectedQty },
          });
          await tx.inventoryCount.update({
            where: { id },
            data: {
              countedItems: await tx.inventoryCountItem.count({
                where: { inventoryCountId: id, countedQty: { not: null } },
              }),
            },
          });
          return { message: v.sku + " · contado " + qty };
        }
        if (data.action === "finish") {
          if (count.completedAt) throw new ConflictError("Contagem encerrada.");
          const missing = await tx.inventoryCountItem.count({
            where: { inventoryCountId: id, countedQty: null },
          });
          if (missing && !data.zeroUncounted)
            throw new ValidationError(
              "Há itens sem contagem. Confira antes de marcá-los como zero.",
            );
          if (missing)
            await tx.$executeRaw`UPDATE inventory_count_items SET counted_qty=0,divergence=-expected_qty WHERE inventory_count_id=${id} AND counted_qty IS NULL`;
          const divergences = await tx.inventoryCountItem.count({
            where: { inventoryCountId: id, divergence: { not: 0 } },
          });
          await tx.inventoryCount.update({
            where: { id },
            data: {
              completedAt: new Date(),
              countedItems: count.totalItems,
              discrepancies: divergences,
              accuracy: count.totalItems
                ? ((count.totalItems - divergences) * 100) / count.totalItems
                : null,
            },
          });
          await createAuditLogTx(
            tx,
            { session },
            "FINISH",
            "InventoryCount",
            id,
            { divergences, missing },
          );
          return { message: "Contagem encerrada para revisão." };
        }
        if (!count.completedAt)
          throw new ConflictError("Encerre a contagem antes do ajuste.");
        const adjusted = await applyCountDifferences(tx, id, count.locationId);
        await tx.inventoryCount.update({
          where: { id },
          data: { appliedAt: new Date() },
        });
        await createAuditLogTx(tx, { session }, "APPLY", "InventoryCount", id, {
          adjusted,
        });
        return { message: "Ajustes aplicados: " + adjusted };
      },
    );
    return NextResponse.json(result);
  } catch (e) {
    return handleApiError(e, request);
  }
}
