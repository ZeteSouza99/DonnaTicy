import { createHmac, timingSafeEqual } from "node:crypto";
import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { UnauthorizedError } from "@/lib/errors";
import { displayName, displaySize } from "@/lib/online-store";
import { PRINT_QUEUE_TAG } from "@/lib/store-cache";
import type { OrderTicketData } from "../../print-service/order-ticket";

/** Sem confirmação nesse tempo, a ficha volta para a fila: perder um pedido é pior que repetir o papel. */
const RETRY_MS = 90_000;
/** Rede de segurança caso o aviso de fila nova se perca. */
const QUEUE_CACHE_SECONDS = 900;

/** Credencial do computador da impressora, derivada do segredo do site: conferi-la não acorda o banco. */
export function printAgentToken(): string {
  return createHmac("sha256", serverEnv().JWT_SECRET).update("print-agent:v1").digest("hex");
}

export function requirePrintAgent(request: NextRequest): void {
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${printAgentToken()}`);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) throw new UnauthorizedError("Impressora não autorizada.");
}

const waiting = { status: "PENDING", order: { deletedAt: null, status: { not: "CANCELLED" as const } } };

/** O serviço pergunta a cada poucos segundos; o banco só é consultado quando a fila muda. */
export const hasPrintJobs = unstable_cache(
  async () => (await prisma.printJob.count({ where: waiting })) > 0,
  ["print-queue-pending"],
  { tags: [PRINT_QUEUE_TAG], revalidate: QUEUE_CACHE_SECONDS },
);

export async function claimPrintJob(origin: string, now = new Date()): Promise<{ id: string; ticket: OrderTicketData } | null> {
  const due = { ...waiting, OR: [{ sentAt: null }, { sentAt: { lt: new Date(now.getTime() - RETRY_MS) } }] };
  const job = await prisma.printJob.findFirst({ where: due, orderBy: { createdAt: "asc" } });
  if (!job) return null;
  // Dois computadores conectados não imprimem a mesma ficha.
  const claimed = await prisma.printJob.updateMany({
    where: { id: job.id, status: "PENDING", sentAt: job.sentAt },
    data: { sentAt: now, attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return null;

  const order = await prisma.order.findUniqueOrThrow({
    where: { id: job.orderId },
    include: {
      customer: { select: { fullName: true, phone: true } },
      items: {
        orderBy: { id: "asc" },
        include: { variant: { select: { sku: true, product: { select: { name: true } }, color: { select: { name: true } }, size: { select: { name: true } } } } },
      },
    },
  });
  const address = (order.shippingAddress ?? {}) as Record<string, string | undefined>;
  return {
    id: job.id,
    ticket: {
      code: order.code,
      createdAt: order.placedAt.toISOString(),
      timeZone: serverEnv().APP_TIMEZONE,
      paid: order.paidAt !== null,
      repeated: job.attempts > 0,
      recipient: address.recipient ?? order.customer.fullName,
      phone: order.customer.phone,
      address: {
        street: `${address.street ?? ""}, ${address.number ?? ""}`, complement: address.complement,
        district: address.district ?? "", zipCode: address.zipCode ?? "",
      },
      items: order.items.map((item) => ({
        name: displayName(item.variant.product.name), color: displayName(item.variant.color.name), size: displaySize(item.variant.size.name),
        sku: item.variant.sku, quantity: item.quantity, totalPrice: Number(item.totalPrice),
      })),
      subtotal: Number(order.subtotal),
      deliveryFee: Number(order.shippingCost),
      total: Number(order.total),
      notes: order.notes ?? undefined,
      url: `${origin}/dashboard/vendas/${order.id}`,
    },
  };
}

export async function finishPrintJob(id: string, result: { ok: boolean; error?: string }): Promise<void> {
  await prisma.printJob.updateMany({
    where: { id, status: "PENDING" },
    data: result.ok
      ? { status: "PRINTED", printedAt: new Date(), error: null }
      : { error: (result.error ?? "Falha na impressora.").slice(0, 300) },
  });
}
