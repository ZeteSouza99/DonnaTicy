import { NextRequest, NextResponse } from "next/server";
import { createAuditLogTx, getClientIp } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, NotFoundError } from "@/lib/errors";
import { refreshStore } from "@/lib/store-cache";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "catalog", "manage");
    const { id } = await params;
    await prisma.$transaction(async (tx) => {
      const photo = await tx.productPhoto.findUnique({ where: { id }, select: { productId: true } });
      if (!photo) throw new NotFoundError("Foto");
      await tx.productPhoto.delete({ where: { id } });
      // Sem foto, a peça sai da loja em vez de aparecer com um espaço vazio.
      if (await tx.productPhoto.count({ where: { productId: photo.productId } }) === 0) {
        await tx.product.update({ where: { id: photo.productId }, data: { onlineVisible: false } });
      }
      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "DELETE", "ProductPhoto", id, { productId: photo.productId });
    });
    refreshStore();
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
