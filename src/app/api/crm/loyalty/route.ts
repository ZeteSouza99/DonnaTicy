import { runIdempotent } from "@/services/idempotency-service";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { ConflictError, handleApiError, NotFoundError } from "@/lib/errors";
import { createLoyaltyTransactionSchema } from "@/schemas/crm";
import { createAuditLogTx, getClientIp } from "@/lib/audit";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission(request, "crm", "read");
    const { searchParams } = new URL(request.url);
    const customerId = searchParams.get("customerId") ?? undefined;

    const where = {
      ...(customerId && { customerId }),
    };

    const transactions = await prisma.loyaltyTransaction.findMany({
      where,
      include: {
        customer: { select: { id: true, fullName: true, tier: true, loyaltyPoints: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    const [total, issued, redeemed] = await Promise.all([
      prisma.loyaltyTransaction.count({ where }),
      prisma.loyaltyTransaction.aggregate({ where: { ...where, points: { gt: 0 } }, _sum: { points: true } }),
      prisma.loyaltyTransaction.aggregate({ where: { ...where, points: { lt: 0 } }, _sum: { points: true } }),
    ]);
    return NextResponse.json({ data: transactions, total, pointsIssued: issued._sum.points ?? 0, pointsRedeemed: Math.abs(redeemed._sum.points ?? 0) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "crm", "write");
    const body = await request.json();
    const input = createLoyaltyTransactionSchema.parse(body);

    const transaction = await runIdempotent(session.sub, "loyalty", request.headers.get("Idempotency-Key"), input, async tx => {
      const updated = await tx.customer.updateMany({
        where: { id: input.customerId, deletedAt: null, ...(input.points < 0 && { loyaltyPoints: { gte: -input.points } }) },
        data: { loyaltyPoints: { increment: input.points } },
      });
      if (!updated.count) {
        if (!await tx.customer.count({ where: { id: input.customerId, deletedAt: null } })) throw new NotFoundError("Cliente");
        throw new ConflictError("Saldo de pontos insuficiente.");
      }
      const loyaltyTx = await tx.loyaltyTransaction.create({
        data: {
          customerId: input.customerId,
          points: input.points,
          type: input.type,
          description: input.description,
          orderId: input.orderId,
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        },
      });

      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "CREATE", "LoyaltyTransaction",
        loyaltyTx.id, { customerId: input.customerId, points: input.points, type: input.type });
      return loyaltyTx;
    });
    return NextResponse.json(transaction, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
