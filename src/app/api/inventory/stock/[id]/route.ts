import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { ConflictError, handleApiError, NotFoundError, ValidationError } from "@/lib/errors";
import { updateStockPositionSchema } from "@/schemas/inventory";
import { createAuditLogTx, getClientIp } from "@/lib/audit";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  try {
    await requirePermission(request, "inventory", "read");
    const { id } = await params;

    const position = await prisma.stockPosition.findUnique({
      where: { id },
      include: {
        variant: {
          select: {
            id: true,
            sku: true,
            product: { select: { id: true, code: true, name: true } },
            color: { select: { name: true, hexValue: true } },
            size: { select: { name: true, code: true } },
          },
        },
        location: { select: { id: true, name: true, code: true, type: true } },
      },
    });

    if (!position) throw new NotFoundError("Posição de estoque");

    return NextResponse.json(position);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "inventory", "write");
    const { id } = await params;

    const { expectedQuantity, expectedUpdatedAt, ...changes } = updateStockPositionSchema.parse(await request.json());
    const updated = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM stock_positions WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.stockPosition.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError("Posição de estoque");
      if ((expectedQuantity !== undefined && existing.quantity !== expectedQuantity) ||
          (expectedUpdatedAt && existing.updatedAt.toISOString() !== expectedUpdatedAt)) {
        throw new ConflictError("O estoque mudou. Recarregue antes de ajustar.");
      }
      const quantity = changes.quantity ?? existing.quantity;
      if (quantity < existing.reservedQty) throw new ValidationError("A quantidade não pode ficar abaixo do saldo reservado.");
      const delta = quantity - existing.quantity;
      const position = await tx.stockPosition.update({
        data: changes,
        where: { id },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              product: { select: { id: true, code: true, name: true } },
              color: { select: { name: true, hexValue: true } },
              size: { select: { name: true, code: true } },
            },
          },
          location: { select: { id: true, name: true, code: true, type: true } },
        },
      });
      if (delta !== 0) await tx.stockMovement.create({ data: {
        variantId: existing.variantId, quantity: Math.abs(delta), reason: "ADJUSTMENT",
        fromLocationId: delta < 0 ? existing.locationId : null,
        toLocationId: delta > 0 ? existing.locationId : null, referenceId: id, referenceType: "StockPosition",
      } });
      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "UPDATE", "StockPosition", id,
        { ...changes, previousQuantity: existing.quantity, sku: position.variant.sku });
      return position;
    });
    return NextResponse.json(updated);
  } catch (error) {
    return handleApiError(error);
  }
}
