import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { requirePermission } from "@/lib/auth";
import { createAuditLogTx } from "@/lib/audit";
import { ConflictError, ValidationError, handleApiError } from "@/lib/errors";
import { endOfDayInZone, startOfDayInZone, storeDay } from "@/lib/date";
import { serverEnv } from "@/lib/env";
import { z } from "@/lib/zod";
import { cashDay, currentCashDay } from "@/services/cash-register";
import { runIdempotent } from "@/services/idempotency-service";
const amount = z
  .number()
  .finite()
  .multipleOf(0.01)
  .min(-99999999)
  .max(99999999);
const methods = ["CASH", "PIX", "DEBIT", "CREDIT"] as const;
const schema = z.object({
  day: z.iso.date(),
  shift: z.number().int().positive().default(1),
  revision: z.number().int().nonnegative().default(0),
  expected: z.object({
    CASH: amount,
    PIX: amount,
    DEBIT: amount,
    CREDIT: amount,
  }),
  counted: z.object({
    CASH: amount,
    PIX: amount,
    DEBIT: amount,
    CREDIT: amount,
  }),
  reason: z.string().trim().max(500),
});
async function summary(tx: Prisma.TransactionClient, day: string, write = false) {
  const state = await cashDay(tx, day, write);
  const zone = serverEnv().APP_TIMEZONE;
  const from = startOfDayInZone(day, zone),
    to = endOfDayInZone(day, zone);
  const rows = await tx.$queryRaw<
    { method: string; amount: number }[]
  >`SELECT method::text, sum(gross_amount)::float8 amount FROM payment_transactions p JOIN orders o ON o.id=p.order_id
 WHERE o.deleted_at IS NULL AND o.location_id=${state.locationId} AND p.status::text IN ('CONFIRMED','REFUND_PENDING','REFUNDED') AND coalesce(p.actual_receipt_date,o.paid_at) BETWEEN ${from} AND ${to} GROUP BY method`;
  const manual = await tx.financialEntry.groupBy({
    by: ["type", "paymentMethod"],
    where: {
      deletedAt: null,
      status: "PAID",
      cashDate: { gte: from, lte: to },
      OR: [{ locationId: state.locationId }, { locationId: null }],
      AND: [
        {
          OR: [
            { type: "REFUND" },
            { orderId: null, type: { in: ["REVENUE", "EXPENSE"] } },
          ],
        },
      ],
    },
    _sum: { amount: true },
  });
  const movements = await tx.cashMovement.findMany({
    where: { opening: { locationId: state.locationId, day } }, orderBy: { createdAt: "desc" },
    select: { id: true, kind: true, amount: true, reason: true, createdAt: true },
  });
  const drawerNet = movements.reduce((sum, m) => sum + (m.kind === "SUPPLY" ? 1 : -1) * Math.round(Number(m.amount) * 100), 0) / 100;
  const earlierClosings = await tx.cashClosing.findMany({
    where: { day, locationId: state.locationId, OR: [{ shift: { lt: state.shift } }, { shift: state.shift, revision: { lt: state.revision } }] },
    orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true, counted: true, expected: true, reason: true },
  });
  const expected = { CASH: (state.opening ?? 0) + drawerNet, PIX: 0, DEBIT: 0, CREDIT: 0 };
  for (const m of methods) {
    const cents =
      Math.round(expected[m] * 100) +
      Math.round((rows.find((r) => r.method === m)?.amount ?? 0) * 100) +
      manual
        .filter((x) => x.paymentMethod === m)
        .reduce(
          (s, x) =>
            s +
            (x.type === "REVENUE" ? 1 : -1) *
              Math.round(Number(x._sum.amount) * 100),
          0,
        );
    expected[m] = cents / 100;
  }
  const pendingDeliveries = await tx.order.count({
    where: {
      locationId: state.locationId,
      payOnDelivery: true,
      paidAt: null,
      deletedAt: null,
      status: { not: "CANCELLED" },
      placedAt: { lte: to },
    },
  });
  const pendingRefunds = await tx.financialEntry.aggregate({
    where: {
      type: "REFUND",
      status: "PENDING",
      deletedAt: null,
      competenceDate: { lte: to },
    },
    _sum: { amount: true },
  });
  return {
    ...state,
    today: currentCashDay(),
    movements,
    earlierClosings,
    drawerNet,
    expected,
    pendingDeliveries,
    pendingRefunds: Number(pendingRefunds._sum.amount ?? 0),
  };
}
export async function GET(request: NextRequest) {
  try {
    await requirePermission(request, "financial", "read");
    const day = z.iso
      .date()
      .parse(
        request.nextUrl.searchParams.get("day") ??
          storeDay(new Date(), serverEnv().APP_TIMEZONE),
      );
    if (request.nextUrl.searchParams.has("status")) {
      const state = await prisma.$transaction(tx => cashDay(tx, day), { isolationLevel: "RepeatableRead" });
      return NextResponse.json({ openingId: state.openingId, revision: state.revision, status: state.saved ? "closed" : state.opening === null ? "unopened" : "open" });
    }
    return NextResponse.json(
      await prisma.$transaction((tx) => summary(tx, day), {
        isolationLevel: "RepeatableRead",
      }),
    );
  } catch (e) {
    return handleApiError(e, request);
  }
}
export async function PUT(request: NextRequest) {
  try {
    const session = await requirePermission(request, "financial", "write");
    const input = z.union([
      z.object({ day: z.iso.date(), closingId: z.string().min(1) }).strict(),
      z.object({ day: z.iso.date(), opening: amount.nonnegative() }).strict(),
    ]).parse(await request.json());
    return NextResponse.json(await prisma.$transaction(async tx => {
      const state = await cashDay(tx, input.day, true);
      if (input.day !== currentCashDay()) throw new ValidationError("Só é possível abrir o caixa de hoje.");
      const [prior] = await tx.$queryRaw<{ day: string }[]>`
        SELECT o.day FROM cash_openings o
        WHERE o.location_id = ${state.locationId} AND o.day < ${input.day}
          AND NOT EXISTS (SELECT 1 FROM cash_closings c WHERE c.location_id = o.location_id AND c.day = o.day AND c.shift = o.shift AND c.revision = o.revision)
        ORDER BY o.day LIMIT 1`;
      if (prior) throw new ConflictError(`Selecione o dia ${prior.day.split("-").reverse().join("/")} e feche o caixa anterior antes de abrir o de hoje.`);
      if ("closingId" in input) {
        if (!state.saved || state.saved.id !== input.closingId) throw new ConflictError("Esse fechamento já mudou. Atualize a página.");
        const originalFund = state.opening ?? z.number().nonnegative().parse((state.saved.expected as Record<string, unknown>).opening);
        const opening = await tx.cashOpening.upsert({
          where: { day_locationId_shift: { day: input.day, locationId: state.locationId, shift: state.shift } },
          update: { revision: { increment: 1 } },
          create: { day: input.day, locationId: state.locationId, shift: state.shift, actorId: session.sub, amount: originalFund, revision: 1 },
        });
        await createAuditLogTx(tx, { session }, "REOPEN", "CashOpening", opening.id, { day: input.day, closingId: input.closingId });
        return { opening: originalFund };
      }
      if (state.saved || state.opening !== null) throw new ConflictError("O caixa já tem uma abertura registrada neste dia.");
      const opening = await tx.cashOpening.create({
        data: { day: input.day, locationId: state.locationId, actorId: session.sub, amount: input.opening },
      });
      await createAuditLogTx(tx, { session }, "OPEN", "CashOpening", opening.id, input);
      return { opening: input.opening };
    }), { status: 201 });
  } catch (e) {
    return handleApiError(e, request);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requirePermission(request, "financial", "write");
    const input = schema.parse(await request.json());
    return NextResponse.json(
      await prisma.$transaction(
        async (tx) => {
          const s = await summary(tx, input.day, true);
          if (s.shift !== input.shift || s.revision !== input.revision) throw new ConflictError("O caixa mudou. Atualize a conferência.");
          if (s.saved) throw new ConflictError("Dia já fechado.");
          if (s.opening === null) throw new ConflictError("Registre a abertura do caixa deste dia antes de fechar.");
          if (methods.some((m) => s.expected[m] !== input.expected[m]))
            throw new ConflictError(
              "Os recebimentos mudaram. Atualize os valores antes de fechar.",
            );
          if (
            methods.some((m) => s.expected[m] !== input.counted[m]) &&
            !input.reason
          )
            throw new ValidationError(
              "Justifique as diferenças antes de fechar.",
            );
          const saved = await tx.cashClosing.create({
            data: {
              day: input.day,
              shift: s.shift,
              revision: s.revision,
              locationId: s.locationId,
              actorId: session.sub,
              expected: { ...s.expected, opening: s.opening, drawerNet: s.drawerNet },
              counted: input.counted,
              reason: input.reason,
            },
          });
          await createAuditLogTx(
            tx,
            { session },
            "CLOSE",
            "CashClosing",
            saved.id,
            { day: input.day },
          );
          return saved;
        },
        { isolationLevel: "ReadCommitted" },
      ),
      { status: 201 },
    );
  } catch (e) {
    return handleApiError(e, request);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await requirePermission(request, "financial", "write");
    const input = z.object({ day: z.iso.date(), openingId: z.string().min(1),
      revision: z.number().int().nonnegative().optional(),
      kind: z.enum(["SUPPLY", "WITHDRAWAL"]), amount: amount.positive(), reason: z.string().trim().min(1).max(500),
    }).parse(await request.json());
    const key = request.headers.get("Idempotency-Key");
    if (!key) throw new ValidationError("Identifique o movimento para evitar duplicidade.");
    const result = await runIdempotent(session.sub, "cash-movement", key, input, async tx => {
      const state = await summary(tx, input.day, true);
      if (input.day !== currentCashDay() || state.saved || state.openingId !== input.openingId || state.revision !== (input.revision ?? 0))
        throw new ConflictError("O caixa informado não está aberto.");
      if (input.kind === "WITHDRAWAL" && input.amount > state.expected.CASH)
        throw new ValidationError("O valor da sangria excede o dinheiro disponível.");
      const movement = await tx.cashMovement.create({ data: {
        openingId: input.openingId, kind: input.kind, amount: input.amount, reason: input.reason, actorId: session.sub,
      } });
      await createAuditLogTx(tx, { session }, input.kind, "CashMovement", movement.id, input);
      return { id: movement.id };
    });
    return NextResponse.json(result);
  } catch (e) { return handleApiError(e, request); }
}
