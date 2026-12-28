import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { generateCustomerCode } from "@/lib/code-generator";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { fromCents, toCents, variantSalePrice } from "@/lib/money";
import { displayName, displaySize, type OnlineOrderInput } from "@/lib/online-store";
import { generatePixPayload, sanitizeTxid } from "@/lib/pix";
import { runIdempotent } from "./idempotency-service";
import { loadOnlineStoreSettings, sellableOnline } from "./online-catalog-service";
import { lockOrder } from "./order-lock";
import { createOrder } from "./order-service";

const ACTOR = "loja-online";
/** Pedidos sem pagamento que um mesmo celular pode manter reservando peças. */
const MAX_OPEN_ORDERS = 3;
const TOKEN = /^[0-9a-f]{40}$/;

async function resolveCustomer(tx: Prisma.TransactionClient, input: OnlineOrderInput): Promise<string> {
  // Duas compras simultâneas do mesmo celular novo não podem criar dois cadastros.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"loja-cliente:" + input.phone}, 0))`;
  const existing = await tx.customer.findUnique({ where: { phone: input.phone }, select: { id: true, deletedAt: true } });
  if (existing) {
    // O cadastro da loja prevalece: quem digita o celular de outra pessoa não altera nem vê os dados dela.
    if (existing.deletedAt) await tx.customer.update({ where: { id: existing.id }, data: { deletedAt: null, isActive: true } });
    return existing.id;
  }
  const created = await tx.customer.create({
    data: { code: generateCustomerCode(), fullName: input.name, phone: input.phone, acquisitionChannel: "ECOMMERCE" },
    select: { id: true },
  });
  return created.id;
}

export async function placeOnlineOrder(input: OnlineOrderInput, key: string, ipAddress?: string): Promise<{ token: string }> {
  return runIdempotent(ACTOR, "orders", key, input, async (tx) => {
    const settings = await loadOnlineStoreSettings(tx);
    if (!settings.enabled) throw new ConflictError("A loja online está fechada no momento.");

    const variants = await tx.productVariant.findMany({
      where: { id: { in: input.items.map((item) => item.variantId) }, deletedAt: null, isActive: true, product: sellableOnline },
      select: { id: true, additionalCost: true, product: { select: { basePrice: true } } },
    });
    const prices = new Map(variants.map((variant) => [variant.id, toCents(variantSalePrice(variant.product.basePrice, variant.additionalCost))]));
    const subtotal = input.items.reduce((sum, item) => {
      const price = prices.get(item.variantId);
      if (price === undefined) throw new ConflictError("Uma peça da sacola saiu da loja. Volte à sacola e confira.");
      return sum + price * item.quantity;
    }, 0);
    const total = fromCents(subtotal + toCents(settings.deliveryFee));
    if (toCents(input.expectedTotal) !== toCents(total)) {
      throw new ConflictError("O valor do pedido mudou. Atualize a sacola e confira antes de pagar.");
    }

    const customerId = await resolveCustomer(tx, input);
    const open = await tx.order.count({ where: { customerId, publicToken: { not: null }, status: "PENDING_PAYMENT", deletedAt: null } });
    if (open >= MAX_OPEN_ORDERS) throw new ConflictError("Você já tem pedidos aguardando o Pix. Conclua um deles antes de fazer outro.");

    const token = randomBytes(20).toString("hex");
    await createOrder(tx, {
      session: null,
      ipAddress,
      online: { publicToken: token },
      input: {
        channel: "ECOMMERCE",
        customerId,
        recipient: input.name,
        deliveryMethod: "STANDARD",
        shippingCost: settings.deliveryFee,
        shippingAddress: { ...input.address, city: "Manaus", state: "AM" },
        items: input.items,
        payments: [{ method: "PIX", amount: total }],
        notes: input.notes,
      },
    });
    return { token };
  });
}

/** O que a compradora vê pelo link do pedido: nada do cadastro dela na loja. */
export async function getOnlineOrder(token: string) {
  if (!TOKEN.test(token)) return null;
  const order = await prisma.order.findFirst({
    where: { publicToken: token, deletedAt: null },
    select: {
      code: true, status: true, subtotal: true, shippingCost: true, discountTotal: true, total: true, placedAt: true, paidAt: true, pixReportedAt: true,
      shippingAddress: true,
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true, quantity: true, totalPrice: true,
          variant: { select: { product: { select: { name: true } }, color: { select: { name: true } }, size: { select: { name: true } } } },
        },
      },
    },
  });
  if (!order) return null;
  const settings = await loadOnlineStoreSettings();
  const address = (order.shippingAddress ?? {}) as Record<string, string | undefined>;
  const awaitingPix = order.status === "PENDING_PAYMENT" && settings.pixKey !== "";
  return {
    code: order.code,
    status: order.status,
    placedAt: order.placedAt.toISOString(),
    paid: order.paidAt !== null,
    pixReported: order.pixReportedAt !== null,
    expiresAt: new Date(order.placedAt.getTime() + settings.pixMinutes * 60_000).toISOString(),
    subtotal: Number(order.subtotal),
    discount: Number(order.discountTotal),
    deliveryFee: Number(order.shippingCost),
    total: Number(order.total),
    address: [`${address.street}, ${address.number}`, address.complement, address.district].filter(Boolean).join(" · "),
    items: order.items.map((item) => ({
      id: item.id,
      quantity: item.quantity,
      total: Number(item.totalPrice),
      name: displayName(item.variant.product.name),
      detail: `${displayName(item.variant.color.name)}, tamanho ${displaySize(item.variant.size.name)}`,
    })),
    whatsapp: settings.whatsapp,
    pix: awaitingPix ? {
      name: settings.pixName,
      payload: generatePixPayload({
        pixKey: settings.pixKey, merchantName: settings.pixName, merchantCity: settings.pixCity,
        amount: Number(order.total), txid: sanitizeTxid(order.code),
      }),
    } : null,
  };
}
export type OnlineOrderView = NonNullable<Awaited<ReturnType<typeof getOnlineOrder>>>;

/** "Já fiz o Pix": segura a reserva e manda a ficha para a impressora. Quem confirma o dinheiro é a loja. */
export async function reportPix(token: string): Promise<void> {
  if (!TOKEN.test(token)) throw new NotFoundError("Pedido");
  await prisma.$transaction(async (tx) => {
    const found = await tx.order.findFirst({ where: { publicToken: token, deletedAt: null }, select: { id: true } });
    if (!found) throw new NotFoundError("Pedido");
    const order = await lockOrder(tx, found.id);
    if (order.status === "CANCELLED") {
      throw new ConflictError("O prazo deste pedido acabou e as peças voltaram para a loja. Se você já pagou, fale com a gente.");
    }
    if (order.status !== "PENDING_PAYMENT" || order.pixReportedAt) return;
    await tx.order.update({ where: { id: order.id }, data: { pixReportedAt: new Date() } });
    await tx.printJob.upsert({ where: { orderId: order.id }, create: { orderId: order.id }, update: {} });
  });
}

export function assertOperationKey(key: string | null): string {
  if (!key) throw new ValidationError("Atualize a página e tente novamente.");
  return key;
}
