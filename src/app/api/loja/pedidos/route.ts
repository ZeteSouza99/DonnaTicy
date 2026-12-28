import { NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@/lib/audit";
import { AppError, handleApiError } from "@/lib/errors";
import { onlineOrderSchema } from "@/lib/online-store";
import { checkRateLimit } from "@/lib/rate-limit";
import { refreshStore } from "@/lib/store-cache";
import { expireOnlineOrders } from "@/services/maintenance-service";
import { assertOperationKey, placeOnlineOrder } from "@/services/online-order-service";

const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 12;

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const ip = getClientIp(request);
    const limit = await checkRateLimit(`loja-pedido:${ip ?? "unknown"}`, WINDOW_MS, MAX_ATTEMPTS);
    if (!limit.allowed) throw new AppError(429, "Muitas tentativas seguidas. Aguarde alguns minutos.", "RATE_LIMITED");
    const input = onlineOrderSchema.parse(await request.json());
    // Peças presas em pedidos vencidos voltam à venda antes desta reserva. Uma falha ali não impede a compra.
    await expireOnlineOrders().catch((error: unknown) => console.error("Falha ao expirar pedidos da loja online:", error));
    const order = await placeOnlineOrder(input, assertOperationKey(request.headers.get("Idempotency-Key")), ip);
    refreshStore();
    return NextResponse.json(order, { status: 201 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
