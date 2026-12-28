import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ConflictError, handleApiError, NotFoundError } from "@/lib/errors";
import { refreshPrintQueue } from "@/lib/store-cache";

/** Coloca a ficha de novo na fila, para papel que acabou ou se perdeu. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    await requirePermission(request, "orders", "write");
    const { id } = await params;
    const order = await prisma.order.findFirst({
      where: { id, deletedAt: null, publicToken: { not: null } }, select: { status: true, pixReportedAt: true, paidAt: true },
    });
    if (!order) throw new NotFoundError("Pedido do site");
    if (order.status === "CANCELLED" || (!order.pixReportedAt && !order.paidAt)) throw new ConflictError("Este pedido não tem ficha para imprimir.");
    await prisma.printJob.upsert({
      where: { orderId: id }, create: { orderId: id }, update: { status: "PENDING", sentAt: null, error: null },
    });
    refreshPrintQueue();
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
