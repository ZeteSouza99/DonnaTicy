import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { printAgentToken } from "@/services/print-queue-service";

/** Entrega a credencial ao navegador do caixa, que a repassa ao serviço local de impressão. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission(request, "settings", "manage");
    return NextResponse.json({ token: printAgentToken() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleApiError(error, request);
  }
}
