import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";
import { getPaginationParams, paginate } from "@/lib/pagination";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission(request, "catalog", "read");
    const params = request.nextUrl.searchParams;
    const { page, limit, skip } = getPaginationParams(params);
    const search = params.get("search")?.trim().slice(0, 100);
    const where = {
      deletedAt: null,
      isActive: true,
      ...(params.get("online") === "true" && { onlineVisible: true }),
      ...(search && { OR: [
        { name: { contains: search, mode: "insensitive" as const } },
        { code: { contains: search, mode: "insensitive" as const } },
      ] }),
    };
    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where, skip, take: limit,
        orderBy: [{ onlineVisible: "desc" }, { name: "asc" }],
        select: {
          id: true, code: true, name: true, basePrice: true, onlineVisible: true, onlineDescription: true,
          category: { select: { name: true } },
          photos: { select: { id: true, colorId: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
          variants: {
            where: { deletedAt: null, isActive: true },
            select: { color: { select: { id: true, name: true } }, stockPositions: { select: { quantity: true, reservedQty: true } } },
          },
        },
      }),
      prisma.product.count({ where }),
    ]);
    return NextResponse.json(paginate(products.map(({ variants, ...product }) => ({
      ...product,
      colors: [...new Map(variants.map((variant) => [variant.color.id, variant.color])).values()],
      available: variants.flatMap((variant) => variant.stockPositions).reduce((sum, stock) => sum + stock.quantity - stock.reservedQty, 0),
    })), total, page, limit));
  } catch (error) {
    return handleApiError(error, request);
  }
}
