import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";
import { storeDay, endOfDayInZone } from "@/lib/date";
import { serverEnv } from "@/lib/env";
export async function GET(request: NextRequest) {
  try {
    const s = await requirePermission(request, "dashboard", "read");
    const zone = serverEnv().APP_TIMEZONE,
      day = storeDay(new Date(), zone),
      today = endOfDayInZone(day, zone);
    const within = new Date(day + "T00:00:00Z");
    within.setUTCDate(within.getUTCDate() + 30);
    const unprintedSince = new Date(Date.now() - 5 * 60_000);
    const [deliveries, finance, imports, lots, last, pix, unprinted] = await Promise.all([
      prisma.order.findMany({
        where: {
          deletedAt: null,
          payOnDelivery: true,
          paidAt: null,
          status: { not: "CANCELLED" },
        },
        select: { id: true, code: true, total: true, status: true },
        orderBy: { placedAt: "asc" },
      }),
      prisma.financialEntry.findMany({
        where: {
          deletedAt: null,
          status: "PENDING",
          OR: [
            { type: "REFUND" },
            { type: "EXPENSE", dueDate: { lte: today } },
          ],
        },
        select: {
          id: true,
          type: true,
          description: true,
          amount: true,
          dueDate: true,
        },
        orderBy: { dueDate: "asc" },
      }),
      prisma.importJob.findMany({
        where: { userId: s.sub, status: { in: ["FAILED", "REVIEW"] } },
        select: { id: true, fileName: true, status: true },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.stockLot.findMany({
        where: { quantity: { gt: 0 }, expiresOn: { lte: within } },
        include: {
          variant: {
            select: {
              sku: true,
              productId: true,
              product: { select: { name: true } },
            },
          },
        },
        orderBy: { expiresOn: "asc" },
      }),
      prisma.setting.findUnique({
        where: { key: "maintenance_last_run" },
        select: { value: true },
      }),
      prisma.order.findMany({
        where: { deletedAt: null, status: "PENDING_PAYMENT", publicToken: { not: null } },
        select: { id: true, code: true, total: true, pixReportedAt: true },
        orderBy: { placedAt: "asc" },
      }),
      prisma.printJob.findMany({
        where: { status: "PENDING", createdAt: { lt: unprintedSince }, order: { deletedAt: null, status: { not: "CANCELLED" } } },
        select: { error: true, order: { select: { id: true, code: true } } },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    return NextResponse.json(
      {
        pix: pix.map((o) => ({
          label: o.code,
          detail: "R$ " + o.total.toFixed(2) + (o.pixReportedAt ? " · cliente informou o Pix" : " · aguardando o Pix"),
          href: "/dashboard/vendas/" + o.id,
        })),
        unprinted: unprinted.map((job) => ({
          label: job.order.code,
          detail: job.error ?? "A impressora ainda não buscou a ficha",
          href: "/dashboard/vendas/" + job.order.id,
        })),
        deliveries: deliveries.map((o) => ({
          label: o.code,
          detail: "R$ " + o.total.toFixed(2),
          href: "/dashboard/vendas/" + o.id,
        })),
        refunds: finance
          .filter((e) => e.type === "REFUND")
          .map((e) => ({
            label: e.description,
            detail: "R$ " + e.amount.toFixed(2),
            href: "/dashboard/financeiro?entryId=" + e.id,
          })),
        due: finance
          .filter((e) => e.type === "EXPENSE")
          .map((e) => ({
            label: e.description,
            detail: "R$ " + e.amount.toFixed(2),
            href: "/dashboard/financeiro?entryId=" + e.id,
          })),
        imports: imports.map((j) => ({
          label: j.fileName,
          detail: j.status === "FAILED" ? "Falhou" : "Em conferência",
          href:
            "/dashboard/catalogo/importar?job=" +
            j.id +
            "&formato=" +
            (j.status === "REVIEW" ? "xml" : "xlsx"),
        })),
        lots: lots.map((l) => ({
          label: l.variant.product.name + " · lote " + l.code,
          detail:
            l.quantity +
            " un. · validade " +
            l.expiresOn.toISOString().slice(0, 10),
          href: "/dashboard/estoque/lotes?id=" + l.id,
        })),
        last: last?.value ?? null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    return handleApiError(e, request);
  }
}
