import { getPaginationParams } from "@/lib/pagination";
import { NextRequest, NextResponse } from "next/server";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

// Clientes detalhados: LTV, ticket médio, RFM, churn
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "reports", "read");
    const contacts = can(session.role, "customers", "write");
    const identify = can(session.role, "customers", "read");

    const params = request.nextUrl.searchParams;
    const paged = params.has("page") || params.has("limit");
    const { page, limit, skip } = getPaginationParams(params);
    const groupQuery = prisma.customer.groupBy({
      by: ["isActive", "tier", "churnRisk"], where: { deletedAt: null },
      _sum: { lifetimeValue: true, totalOrders: true }, _count: { _all: true },
    });
    const [customers, groups, buyers] = await prisma.$transaction([
      prisma.customer.findMany({
        where: { deletedAt: null },
        select: {
          id: true, code: true, fullName: identify, email: contacts, phone: contacts, cpf: contacts,
          tier: true, lifetimeValue: true, totalOrders: true, avgTicket: true, loyaltyPoints: true,
          firstPurchaseAt: true, lastPurchaseAt: true, avgRepurchaseDays: true, churnRisk: true,
          acquisitionChannel: true, createdAt: true, isActive: true,
        },
        orderBy: [{ lifetimeValue: "desc" }, { id: "asc" }],
        ...(paged && { take: limit, skip }),
      }),
      groupQuery,
      prisma.customer.aggregate({
        where: { deletedAt: null, totalOrders: { gt: 0 } }, _avg: { avgTicket: true }, _count: { _all: true },
      }),
    ], { isolationLevel: "RepeatableRead" });

    const now = Date.now();
    const rows = customers.map((c) => {
      const daysSince = c.lastPurchaseAt
        ? Math.floor((now - c.lastPurchaseAt.getTime()) / (24 * 60 * 60 * 1000))
        : null;
      return {
        id: c.id,
        code: c.code,
        name: identify ? c.fullName : c.code,
        ...(contacts && { email: c.email, phone: c.phone, cpf: c.cpf }),
        tier: c.tier,
        lifetimeValue: Number(c.lifetimeValue),
        totalOrders: c.totalOrders,
        avgTicket: Number(c.avgTicket),
        loyaltyPoints: c.loyaltyPoints,
        firstPurchaseAt: c.firstPurchaseAt,
        lastPurchaseAt: c.lastPurchaseAt,
        daysSinceLastPurchase: daysSince,
        avgRepurchaseDays: c.avgRepurchaseDays,
        churnRisk: c.churnRisk,
        acquisitionChannel: c.acquisitionChannel,
        createdAt: c.createdAt,
        isActive: c.isActive,
      };
    });

    const summary = {
      total: 0, active: 0, totalLTV: 0, avgLTV: 0, totalOrders: 0, avgTicket: Number(buyers._avg.avgTicket ?? 0),
      byTier: { BRONZE: 0, SILVER: 0, GOLD: 0, VIP: 0 },
      churnRisk: { LOW: 0, MEDIUM: 0, HIGH: 0, CHURNED: 0 }, noPurchases: 0,
    };
    for (const group of groups) {
      const count = group._count._all;
      summary.total += count;
      if (group.isActive) summary.active += count;
      summary.byTier[group.tier] += count;
      if (group.churnRisk) summary.churnRisk[group.churnRisk] += count;
      summary.totalLTV += Number(group._sum.lifetimeValue ?? 0);
      summary.totalOrders += group._sum.totalOrders ?? 0;
    }
    summary.avgLTV = summary.total ? summary.totalLTV / summary.total : 0;
    summary.noPurchases = summary.total - buyers._count._all;

    return NextResponse.json(
      { summary, rows, ...(paged && { page, limit, totalPages: Math.ceil(summary.total / limit) }) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
