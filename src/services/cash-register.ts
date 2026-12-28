import type { Prisma } from "@prisma/client";
import { storeDay } from "@/lib/date";
import { serverEnv } from "@/lib/env";
import { ConflictError, ValidationError } from "@/lib/errors";

export const currentCashDay = () => storeDay(new Date(), serverEnv().APP_TIMEZONE);

// Vendas, movimentos e fechamento esperam a mesma trava até o commit.
export async function lockCash(tx: Prisma.TransactionClient, locationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"cash:" + locationId}, 0))`;
}

export async function activeCashForSale(tx: Prisma.TransactionClient, locationId: string, expectedId?: string, revision = 0) {
  await lockCash(tx, locationId);
  const day = currentCashDay();
  const opening = await tx.cashOpening.findFirst({ where: { day, locationId }, orderBy: { shift: "desc" } });
  if (!opening || await tx.cashClosing.findUnique({
    where: { day_locationId_shift_revision: { day, locationId, shift: opening.shift, revision: opening.revision } }, select: { id: true },
  })) throw new ConflictError("Abra o caixa em Vendas antes de registrar a venda.");
  if (expectedId && (expectedId !== opening.id || opening.revision !== revision)) throw new ConflictError("O caixa mudou. Confira a abertura e tente novamente.");
  return opening;
}

export async function cashDay(tx: Prisma.TransactionClient, day: string, write = false, locationId?: string) {
  const zone = serverEnv().APP_TIMEZONE;
  if (day > storeDay(new Date(), zone))
    throw new ValidationError("Escolha um dia até hoje.");
  const store = await tx.location.findFirstOrThrow({
    where: { id: locationId, type: "STORE", isActive: true, deletedAt: null },
  });
  if (write) await lockCash(tx, store.id);
  const where = { day, locationId: store.id };
  const last = await tx.cashClosing.findFirst({ where, orderBy: { shift: "desc" }, select: { shift: true } });
  const latest = await tx.cashOpening.findFirst({ where, orderBy: { shift: "desc" }, select: { shift: true } });
  const shift = Math.max(latest?.shift ?? 1, last?.shift ?? 1);
  const key = { day_locationId_shift: { ...where, shift } };
  const started = await tx.cashOpening.findUnique({ where: key });
  const revision = started?.revision ?? 0;
  const saved = await tx.cashClosing.findUnique({ where: { day_locationId_shift_revision: { ...where, shift, revision } } });
  const first = shift > 1 ? await tx.cashOpening.findFirst({ where, orderBy: { shift: "asc" } }) : started;
  return { ...where, shift, revision, openingId: started?.id ?? null, opening: first ? Number(first.amount) : null, saved };
}
