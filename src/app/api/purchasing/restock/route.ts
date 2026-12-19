import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { createAuditLogTx } from "@/lib/audit";
import { ConflictError, ValidationError, handleApiError } from "@/lib/errors";
import { z } from "@/lib/zod";
import { lockStockPositions } from "@/services/stock-lock";
export async function GET(request: NextRequest) {
  try {
    await requirePermission(request, "purchasing", "read");
    const suggestions =
      await prisma.$queryRaw`SELECT v.id as "variantId",l.id as "locationId",v.sku,p.name,p.sale_unit as unit,sp.quantity-sp.reserved_qty as available,sp.min_stock as minimum,
 outstanding.qty::int as ordered,greatest(0,greatest(sp.max_stock,sp.min_stock+1)-(sp.quantity-sp.reserved_qty)-outstanding.qty)::int as suggested,
 src.supplier_id as "supplierId",src.name as supplier
 FROM stock_positions sp JOIN product_variants v ON v.id=sp.variant_id JOIN products p ON p.id=v.product_id JOIN locations l ON l.id=sp.location_id
 LEFT JOIN LATERAL (SELECT s.id supplier_id,s.company_name name FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id JOIN suppliers s ON s.id=i.supplier_id WHERE ii.variant_id=v.id AND s.deleted_at IS NULL AND s.is_active ORDER BY i.issue_date DESC,ii.id DESC LIMIT 1) src ON true
 CROSS JOIN LATERAL (SELECT coalesce(sum(quantity-received),0) qty FROM retail_restocks r WHERE r.variant_id=v.id AND r.location_id=l.id AND r.status IN ('DRAFT','ORDERED')) outstanding
 WHERE p.deleted_at IS NULL AND p.is_active AND v.deleted_at IS NULL AND v.is_active AND l.type='STORE' AND l.deleted_at IS NULL AND l.is_active AND sp.min_stock>0 AND sp.quantity-sp.reserved_qty<=sp.min_stock
 ORDER BY src.name NULLS LAST,available,v.sku`;
    const active = await prisma.retailRestock.findMany({
      where: { status: { in: ["DRAFT", "ORDERED"] } },
      include: {
        supplier: { select: { companyName: true } },
        variant: { select: { sku: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return NextResponse.json({ suggestions, active });
  } catch (e) {
    return handleApiError(e, request);
  }
}
export async function POST(request: NextRequest) {
  try {
    const session = await requirePermission(request, "purchasing", "write");
    const input = z
      .discriminatedUnion("action", [
        z.object({
          action: z.literal("draft"),
          variantId: z.string(),
          locationId: z.string(),
          supplierId: z.string(),
          quantity: z.number().int().positive().max(100000),
        }),
        z.object({ action: z.enum(["order", "cancel"]), id: z.string() }),
      ])
      .parse(await request.json());
    const result = await prisma.$transaction(async (tx) => {
      if (input.action === "draft") {
        await lockStockPositions(tx, [input]);
        const pos = await tx.stockPosition.findUniqueOrThrow({
          where: {
            variantId_locationId: {
              variantId: input.variantId,
              locationId: input.locationId,
            },
          },
          include: { variant: { include: { product: true } }, location: true },
        });
        if (
          !pos.variant.isActive ||
          pos.variant.deletedAt ||
          !pos.variant.product.isActive ||
          pos.variant.product.deletedAt ||
          pos.location.type !== "STORE" ||
          !pos.location.isActive ||
          pos.location.deletedAt ||
          !pos.minStock ||
          pos.quantity - pos.reservedQty > pos.minStock
        )
          throw new ConflictError("Posição indisponível ou já reposta.");
        await tx.supplier.findFirstOrThrow({
          where: { id: input.supplierId, isActive: true, deletedAt: null },
        });
        if (
          await tx.retailRestock.count({
            where: {
              variantId: input.variantId,
              locationId: input.locationId,
              status: "DRAFT",
            },
          })
        )
          throw new ConflictError("Já existe um rascunho para o SKU.");
        const r = await tx.retailRestock.create({
          data: {
            supplierId: input.supplierId,
            variantId: input.variantId,
            locationId: input.locationId,
            quantity: input.quantity,
          },
        });
        await createAuditLogTx(
          tx,
          { session },
          "DRAFT",
          "RetailRestock",
          r.id,
          { quantity: r.quantity },
        );
        return r;
      }
      const statuses =
        input.action === "order" ? ["DRAFT"] : ["DRAFT", "ORDERED"];
      const status = input.action === "order" ? "ORDERED" : "CANCELLED";
      const r = await tx.retailRestock.updateMany({
        where: { id: input.id, status: { in: statuses } },
        data: { status },
      });
      if (!r.count) throw new ValidationError("Recarregue a reposição.");
      await createAuditLogTx(
        tx,
        { session },
        status,
        "RetailRestock",
        input.id,
        {},
      );
      return { status };
    });
    return NextResponse.json(result);
  } catch (e) {
    return handleApiError(e, request);
  }
}
