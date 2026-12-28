import { NextRequest, NextResponse } from "next/server";
import { createAuditLogTx, getClientIp } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError, NotFoundError, ValidationError } from "@/lib/errors";
import { refreshStore } from "@/lib/store-cache";
import { MAX_PHOTOS, preparePhoto } from "@/services/product-photo-service";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "catalog", "manage");
    const { id } = await params;
    const colorId = request.nextUrl.searchParams.get("colorId") || null;
    const images = await preparePhoto(Buffer.from(await request.arrayBuffer()));
    const photo = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${id} FOR UPDATE`;
      const product = await tx.product.findFirst({
        where: { id, deletedAt: null },
        select: { _count: { select: { photos: true } }, variants: { where: { colorId: colorId ?? undefined }, select: { id: true }, take: 1 } },
      });
      if (!product) throw new NotFoundError("Produto");
      if (colorId && product.variants.length === 0) throw new ValidationError("Esta peça não tem a cor escolhida.");
      if (product._count.photos >= MAX_PHOTOS) throw new ValidationError(`Cada peça aceita até ${MAX_PHOTOS} fotos.`);
      const created = await tx.productPhoto.create({
        data: { productId: id, colorId, ...images, sortOrder: product._count.photos },
        select: { id: true, colorId: true },
      });
      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "CREATE", "ProductPhoto", created.id, { productId: id, colorId });
      return created;
    });
    refreshStore();
    return NextResponse.json(photo, { status: 201 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
