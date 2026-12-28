import { runAutomations } from "./automation-service";
import { advancePendingImports } from "./import-job-service";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { purgeExpiredRateLimits } from "@/lib/rate-limit";
import { lockOrder } from "./order-lock";
import { updateOrderStatus } from "./order-status-service";
import { loadOnlineStoreSettings } from "./online-catalog-service";

const EXPIRE_BATCH = 200;

function logFailure(task: string, error: unknown): void {
  console.error(JSON.stringify({
    scope: "maintenance",
    level: "error",
    task,
    message: error instanceof Error ? error.message : String(error),
    timestamp: new Date().toISOString(),
  }));
}

async function cancelStaleOrders(where: Prisma.OrderWhereInput, cutoff: Date): Promise<number> {
  // Pix informado pela compradora fica à espera da conferência da loja: cancelar perderia um pedido pago.
  const unpaid = { status: "PENDING_PAYMENT", pixReportedAt: null, placedAt: { lt: cutoff }, deletedAt: null } as const;
  const stale = await prisma.order.findMany({
    where: { ...where, ...unpaid },
    select: { id: true },
    orderBy: { placedAt: "asc" },
    take: EXPIRE_BATCH,
  });

  let expired = 0;
  let failures = 0;
  for (const { id } of stale) {
    try {
      const cancelled = await prisma.$transaction(async (tx) => {
        const current = await lockOrder(tx, id);
        if (current.status !== "PENDING_PAYMENT" || current.pixReportedAt || current.placedAt >= cutoff) return false;
        await updateOrderStatus(tx, {
          id,
          input: { status: "CANCELLED", cancelReason: "Pagamento não confirmado no prazo" },
          session: null,
        });
        return true;
      });
      if (cancelled) expired++;
    } catch (error) {
      // Um pedido que exige conciliação manual não impede expirar os demais.
      failures++;
      logFailure(`expire-order:${id}`, error);
    }
  }
  if (failures) throw new Error(`Falha ao expirar ${failures} pedido(s). Consulte o log de manutenção.`);
  return expired;
}

/** Cancela pedidos remotos sem pagamento confirmado no prazo, liberando a reserva de estoque. */
export async function expirePendingOrders(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - serverEnv().PENDING_ORDER_TTL_HOURS * 3_600_000);
  return cancelStaleOrders({ channel: { not: "STORE" } }, cutoff);
}

/**
 * Libera as peças de pedidos do site cujo prazo do Pix acabou. O cron é diário, então isto
 * também roda antes de cada pedido novo, na página do pedido e na consulta da impressora.
 */
export async function expireOnlineOrders(now = new Date()): Promise<number> {
  const { pixMinutes } = await loadOnlineStoreSettings();
  return cancelStaleOrders({ publicToken: { not: null } }, new Date(now.getTime() - pixMinutes * 60_000));
}

export async function expireStoreCredits(now = new Date()): Promise<number> {
  const result = await prisma.storeCredit.updateMany({
    where: { status: { in: ["ACTIVE", "PARTIALLY_USED"] }, expiresAt: { lt: now } },
    data: { status: "EXPIRED" },
  });
  return result.count;
}

export async function purgeRevokedTokens(now = new Date()): Promise<number> {
  const result = await prisma.revokedToken.deleteMany({ where: { expiresAt: { lt: now } } });
  return result.count;
}

async function attempt(task: string, run: () => Promise<number>): Promise<number | null> {
  try {
    return await run();
  } catch (error) {
    logFailure(task, error);
    return null;
  }
}

/** Rotinas diárias do cron (/api/maintenance); cada uma falha isoladamente. */
export async function runMaintenance() {
  return {
    automationsExecuted: await attempt("automations", () => runAutomations()),
    importedBatches: await attempt("imports", advancePendingImports),
    purgedRateLimits: await attempt("rate-limits", purgeExpiredRateLimits),
    purgedRevokedTokens: await attempt("revoked-tokens", () => purgeRevokedTokens()),
    expiredStoreCredits: await attempt("store-credits", () => expireStoreCredits()),
    expiredOrders: await attempt("pending-orders", () => expirePendingOrders()),
    expiredOnlineOrders: await attempt("online-orders", () => expireOnlineOrders()),
  };
}
