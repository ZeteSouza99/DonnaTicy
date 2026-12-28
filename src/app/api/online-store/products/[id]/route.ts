import { NextRequest, NextResponse } from "next/server";
import { createAuditLogTx, getClientIp } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, NotFoundError, ValidationError } from "@/lib/errors";
import { refreshStore } from "@/lib/store-cache";
import { z } from "@/lib/zod";

const patchSchema = z.object({
  onlineVisible: z.boolean().optional(),
  onlineDescription: z.string().trim().max(1000).nullable().optional(),
});

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "catalog", "manage");
    const { id } = await params;
    const input = patchSchema.parse(await request.json());
    const updated = await prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id, deletedAt: null }, select: { _count: { select: { photos: true } } } });
      if (!product) throw new NotFoundError("Produto");
      if (input.onlineVisible && product._count.photos === 0) throw new ValidationError("Envie ao menos uma foto antes de publicar a peça.");
      const saved = await tx.product.update({
        where: { id },
        data: { onlineVisible: input.onlineVisible, onlineDescription: input.onlineDescription === "" ? null : input.onlineDescription },
        select: { id: true, onlineVisible: true, onlineDescription: true },
      });
      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "UPDATE", "Product", id, input);
      return saved;
    });
    refreshStore();
    return NextResponse.json(updated);
  } catch (error) {
    return handleApiError(error, request);
  }
}
