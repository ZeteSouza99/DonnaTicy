import { getPaginationParams } from "@/lib/pagination";
import { updateCountSchema } from "@/schemas/inventory";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { handleApiError, NotFoundError, ConflictError, ValidationError } from "@/lib/errors";
import { createAuditLogTx, getClientIp } from "@/lib/audit";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  try {
    await requirePermission(request, "inventory", "read");
    const { id } = await params;

    const { page, limit, skip } = getPaginationParams(request.nextUrl.searchParams);
    const count = await prisma.inventoryCount.findUnique({
      where: { id },
      include: {
        items: {
          orderBy: { id: "asc" }, skip, take: limit,
        },
      },
    });

    if (!count) throw new NotFoundError("Contagem de inventário");
    const variants=await prisma.productVariant.findMany({where:{id:{in:count.items.map(i=>i.variantId)}},select:{id:true,sku:true,product:{select:{name:true}}}});const details=new Map(variants.map(v=>[v.id,v]));
    return NextResponse.json({ ...count,items:count.items.map(i=>({...i,variant:details.get(i.variantId)})), page, limit, totalPages: Math.ceil(count.totalItems / limit) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "inventory", "write");
    const { id } = await params;
    const { items } = updateCountSchema.parse(await request.json());
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM inventory_counts WHERE id = ${id} FOR UPDATE`;
      const count = await tx.inventoryCount.findUnique({ where: { id } });
      if (!count) throw new NotFoundError("Contagem de inventário");
      if (count.completedAt) throw new ConflictError("Contagem já finalizada.");
      const expected = await tx.inventoryCountItem.findMany({
        where: { inventoryCountId: id, variantId: { in: items.map(item => item.variantId) } },
        select: { variantId: true, expectedQty: true },
      });
      if (expected.length !== items.length) throw new ValidationError("Variante fora desta contagem.");
      const quantities = new Map(expected.map(item => [item.variantId, item.expectedQty]));
      for (const { variantId, countedQty } of items) {
        await tx.inventoryCountItem.update({
          where: { inventoryCountId_variantId: { inventoryCountId: id, variantId } },
          data: { countedQty, divergence: countedQty - quantities.get(variantId)! },
        });
      }

      const countedItems = await tx.inventoryCountItem.count({ where: { inventoryCountId: id, countedQty: { not: null } } });
      const discrepancies = await tx.inventoryCountItem.count({ where: { inventoryCountId: id, divergence: { not: 0 } } });
      const accuracy = countedItems > 0
        ? (countedItems - discrepancies) / countedItems * 100
        : null;

      const isComplete = countedItems === count.totalItems;

      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "UPDATE", "InventoryCount", id, { itemsUpdated: items.length });
      return tx.inventoryCount.update({
        where: { id },
        data: {
          countedItems,
          discrepancies,
          accuracy,
          ...(isComplete && { completedAt: new Date() }),
        },
      });
    });

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
