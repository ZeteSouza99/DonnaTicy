import type { Order, PaymentTransaction, Prisma } from "@prisma/client";
import { allocateCents } from "@/lib/allocations";
import { storeDay } from "@/lib/date";
import { serverEnv } from "@/lib/env";
import { ConflictError, ValidationError } from "@/lib/errors";
import { fromCents, toCents } from "@/lib/money";
import { paymentDiscountCents, type DiscountUnit } from "@/lib/payment-discount";
import { cashDay } from "./cash-register";

export function receiptDay(payment: Pick<PaymentTransaction, "actualReceiptDate" | "status">, order: Pick<Order, "paidAt">) {
  const received = payment.actualReceiptDate ?? order.paidAt;
  return payment.status === "CONFIRMED" && received ? storeDay(received, serverEnv().APP_TIMEZONE) : null;
}

export async function isReceiptDayClosed(tx: Prisma.TransactionClient, locationId: string | null, day: string | null, lock = false) {
  return day && locationId ? !!(await cashDay(tx, day, lock, locationId)).saved : false;
}

export async function applyPaymentDiscount(tx: Prisma.TransactionClient, order: Order, payment: PaymentTransaction,
  revenue: { id: string; amount: Prisma.Decimal }, discount: { unit: DiscountUnit; value: number }) {
  const base = toCents(payment.grossAmount);
  const cents = paymentDiscountCents(base, discount.unit, discount.value);
  const merchandise = toCents(order.total) - toCents(order.shippingCost);
  if (cents <= 0 || cents > base || cents > merchandise || (discount.unit === "PERCENT" && discount.value > 100))
    throw new ValidationError("O desconto deve ser de pelo menos R$ 0,01 e caber no recebimento e no valor das mercadorias.");
  if (toCents(revenue.amount) !== toCents(order.total))
    throw new ConflictError("O valor da receita diverge da venda. Confira o lançamento financeiro.");
  if (payment.anticipatedAt || Number(payment.adminFeeAmount) || Number(payment.adminFeeRate) ||
      Number(payment.anticipationFeeAmount) || Number(payment.anticipationFeeRate) || toCents(payment.netAmount) !== base)
    throw new ConflictError("Este recebimento tem taxas ou antecipação registradas e exige conciliação financeira.");
  const amount = fromCents(base - cents);
  const total = fromCents(toCents(order.total) - cents);
  const discountTotal = fromCents(toCents(order.discountTotal) + cents);
  const items = await tx.orderItem.findMany({ where: { orderId: order.id }, orderBy: { id: "asc" } });
  const gross = items.map(i => toCents(i.unitPrice) * i.quantity);
  const stored = items.map(i => toCents(i.totalPrice));
  const current = stored.reduce((a,b) => a+b, 0) === merchandise ? stored : allocateCents(merchandise, gross);
  const reductions = allocateCents(cents, current);
  for (const [index, item] of items.entries()) {
    const net = current[index] - reductions[index];
    await tx.orderItem.update({ where: { id: item.id }, data: { totalPrice: fromCents(net), discount: fromCents(gross[index] - net) } });
  }
  await tx.order.update({ where: { id: order.id }, data: { total, discountTotal } });
  await tx.financialEntry.update({ where: { id: revenue.id }, data: { amount: total } });
  await tx.$queryRaw`SELECT id FROM customers WHERE id = ${order.customerId} FOR NO KEY UPDATE`;
  const stats = await tx.order.aggregate({ where: { customerId: order.customerId, deletedAt: null, status: { not: "CANCELLED" } }, _sum: { total: true }, _count: true });
  const lifetimeValue = Number(stats._sum.total ?? 0);
  await tx.customer.update({ where: { id: order.customerId }, data: { lifetimeValue, avgTicket: fromCents(Math.round(toCents(lifetimeValue) / stats._count)) } });
  return { amount, total, discountTotal, additionalDiscount: fromCents(cents) };
}
