import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";
import { getPaginationParams, paginate } from "@/lib/pagination";
export async function GET(request: NextRequest) {
  try {
    await requirePermission(request, "inventory", "read");
    const qs = request.nextUrl.searchParams,
      { page, limit, skip } = getPaginationParams(qs),
      id = qs.get("id"),
      search = qs.get("search")?.trim();
    const where = {
      ...(id && { id }),
      ...(search && {
        OR: [
          { code: { contains: search, mode: "insensitive" as const } },
          {
            variant: {
              sku: { contains: search, mode: "insensitive" as const },
            },
          },
          {
            variant: {
              product: {
                name: { contains: search, mode: "insensitive" as const },
              },
            },
          },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      prisma.stockLot.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ expiresOn: "asc" }, { id: "asc" }],
        include: {
          variant: {
            select: {
              sku: true,
              product: { select: { name: true, saleUnit: true } },
            },
          },
          allocations: {
            take: 20,
            orderBy: { movement: { createdAt: "desc" } },
            select: {
              quantity: true,
              movement: {
                select: {
                  reason: true,
                  referenceId: true,
                  referenceType: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      }),
      prisma.stockLot.count({ where }),
    ]);
    return NextResponse.json(paginate(rows, total, page, limit));
  } catch (e) {
    return handleApiError(e, request);
  }
}
