import { NextRequest, NextResponse } from "next/server";
import { archiveCatalog } from "@/services/catalog-archive-service";
import { requirePermission } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { bulkDeleteProductsSchema } from "@/schemas/catalog";
import { getClientIp } from "@/lib/audit";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "catalog", "manage");
    const body = await request.json();
    const { ids } = bulkDeleteProductsSchema.parse(body);

    const deleted = await archiveCatalog(ids, "product", session, getClientIp(request));
    return NextResponse.json({
      deleted,
      message: `${deleted} produto(s) removido(s) com sucesso.`,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
