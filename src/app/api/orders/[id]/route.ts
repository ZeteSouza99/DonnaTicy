import { z } from "@/lib/zod";
import { refreshPrintQueue } from "@/lib/store-cache";
import { lockOrder } from "@/services/order-lock";
import { ConflictError } from "@/lib/errors";
import { createAuditLogTx } from "@/lib/audit";
import { getReturnBalances } from "@/services/return-balance-service";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { handleApiError, NotFoundError } from "@/lib/errors";
import { updateOrderStatusSchema } from "@/schemas/sales";
import { getClientIp } from "@/lib/audit";
import { updateOrderStatus } from "@/services/order-status-service";
import { runIdempotent } from "@/services/idempotency-service";
import { applyPaymentDiscount, isReceiptDayClosed, receiptDay } from "@/services/payment-adjustment";

const method = z.enum(["DEBIT","CREDIT","CASH","PIX"]);
const paymentCorrection = z.object({
  paymentId:z.string().min(1), previousMethod:method, previousInstallments:z.number().int().positive(),
  method, installments:z.number().int().min(1).max(12).default(1),
  discount:z.object({
    unit:z.enum(["BRL","PERCENT"]), value:z.number().finite().positive().multipleOf(.01).max(99999999),
    previousAmount:z.number().nonnegative().multipleOf(.01), previousTotal:z.number().nonnegative().multipleOf(.01),
    reason:z.string().trim().min(1).max(500),
  }).optional(),
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  try {
    await requirePermission(request, "orders", "read");
    const { id } = await params;

    const order = await prisma.order.findFirst({
      where: { id, deletedAt: null },
      include: {
        customer: {
          select: { id: true, code: true, fullName: true, phone: true, email: true, tier: true },
        },
        location: { select: { id: true, name: true, code: true } },
        seller: { select: { id: true, name: true } },
        coupon: { select: { id: true, code: true, discountValue: true } },
        usedStoreCredit: { select: { code: true } },
        items: {
          include: {
            variant: {
              select: {
                sku: true,barcode:true,
                product: { select: { code: true, name: true } },
                color: { select: { name: true, hexValue: true } },
                size: { select: { name: true } },
              },
            },
          },
        },
        payments: true,
        cancellationRefund: { select: { id: true, amount: true, status: true } },
        shipments: true,
        returnRequests: {
          where: { deletedAt: null },
          select: { id: true, code: true, status: true, type: true, createdAt: true },
        },
      },
    });

    if (!order) throw new NotFoundError("Pedido");

    const balances = await getReturnBalances(prisma, id);
    const closedPaymentIds: string[] = [];
    if (request.nextUrl.searchParams.has("paymentReview")) {
      const days = new Set(order.payments.map(p => receiptDay(p, order)).filter((d): d is string => !!d));
      for (const day of days) {
        if (await isReceiptDayClosed(prisma, order.locationId, day))
          closedPaymentIds.push(...order.payments.filter(p => receiptDay(p, order) === day).map(p => p.id));
      }
    }
    return NextResponse.json({ ...order, closedPaymentIds, items: order.items.map(item => ({ ...item, returnableQty: balances.get(item.id)?.remaining ?? 0, returnedQty: balances.get(item.id)?.settled ?? 0, netReturnCents: balances.get(item.id)?.netCents ?? 0 })) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "orders", "write");
    const { id } = await params;
    const body = await request.json();
    if(body.action==="receiveDelivery"){
      const input=z.object({payments:z.array(z.object({id:z.string(),previousMethod:z.string(),method:z.enum(["PIX","DEBIT","CREDIT","CASH"]),installments:z.number().int().min(1).max(24),amount:z.number().nonnegative().multipleOf(0.01)}))}).parse(body);
      const result=await prisma.$transaction(async tx=>{const order=await lockOrder(tx,id);
        if(!order.payOnDelivery || order.status!=="OUT_FOR_DELIVERY" || order.paidAt)throw new ConflictError("Reabra o pedido para conferir o recebimento.");
        const payments=await tx.paymentTransaction.findMany({where:{orderId:id,status:"PENDING"}});
        if(input.payments.length!==payments.length || new Set(input.payments.map(p=>p.id)).size!==payments.length)throw new ConflictError("Confira todos os recebimentos.");
        for(const p of input.payments){const prior=payments.find(x=>x.id===p.id);if(!prior||prior.gateway!=="INTERNAL"||prior.method!==p.previousMethod||Number(prior.grossAmount)!==p.amount)throw new ConflictError("Recebimento divergente. Confira o valor e o método anterior.");
          await tx.paymentTransaction.update({where:{id:p.id},data:{method:p.method,installments:p.method==="CREDIT"?p.installments:1}});}
        const methods=new Set(input.payments.map(p=>p.method));
        await tx.financialEntry.updateMany({where:{orderId:id,type:"REVENUE",status:"PENDING",deletedAt:null},data:{paymentMethod:methods.size===1?input.payments[0].method:null}});
        await createAuditLogTx(tx,{session,ipAddress:getClientIp(request)},"DELIVERY_RECEIPT","Order",id,{payments:input.payments});
        return updateOrderStatus(tx,{id,input:{status:"DELIVERED"},session,ipAddress:getClientIp(request)});
      });return NextResponse.json(result);
    }
    if (body.action === "changePayment") {
      const input = paymentCorrection.parse(body);
      const key = request.headers.get("Idempotency-Key");
      if (input.discount && !key) throw new ConflictError("Identifique o ajuste para evitar duplicidade.");
      const result = await runIdempotent(session.sub, "payment-correction", key, {id,...input}, async tx => {
        const order = await lockOrder(tx, id);
        if (order.status === "CANCELLED" || await tx.exchange.count({where:{orderId:id}}) || await tx.returnRequest.count({where:{orderId:id,deletedAt:null}}))
          throw new ConflictError("Pedido cancelado ou com troca/devolução. Confira o acerto financeiro.");
        const payment = await tx.paymentTransaction.findFirst({where:{id:input.paymentId,orderId:id,gateway:"INTERNAL",status:{in:["PENDING","CONFIRMED"]},method:{in:["CREDIT","DEBIT","CASH","PIX"]}}});
        if (!payment) throw new ConflictError("Recebimento indisponível para alteração.");
        const installments = input.method === "CREDIT" ? input.installments : 1;
        if (!input.discount && payment.method === input.method && payment.installments === installments) return {changed:false};
        if (payment.method !== input.previousMethod || payment.installments !== input.previousInstallments) throw new ConflictError("Pagamento alterado em outra sessão. Reabra a venda.");
        if (input.discount && (input.discount.previousAmount !== Number(payment.grossAmount) || input.discount.previousTotal !== Number(order.total)))
          throw new ConflictError("Os valores mudaram. Reabra a venda para conferir o recebimento.");
        if (await isReceiptDayClosed(tx, order.locationId, receiptDay(payment, order), true))
          throw new ConflictError("O caixa do dia desse recebimento está fechado. Confira o fechamento antes de ajustar.");
        const revenues = await tx.financialEntry.findMany({where:{orderId:id,type:"REVENUE",deletedAt:null}});
        if (revenues.length !== 1 || revenues[0].status === "CANCELLED") throw new ConflictError("Concilie a receita deste pedido antes de alterar.");
        const adjustment = input.discount ? await applyPaymentDiscount(tx, order, payment, revenues[0], input.discount) : null;
        await tx.paymentTransaction.update({where:{id:payment.id},data:{method:input.method,installments,
          ...(adjustment && { grossAmount: adjustment.amount, netAmount: adjustment.amount })}});
        const methods = await tx.paymentTransaction.findMany({where:{orderId:id,status:{in:["PENDING","CONFIRMED"]}},select:{method:true}});
        await tx.financialEntry.update({where:{id:revenues[0].id},data:{paymentMethod:methods.every(p=>p.method===input.method)?input.method:null}});
        await createAuditLogTx(tx,{session,ipAddress:getClientIp(request)},adjustment ? "PAYMENT_ADJUSTMENT" : "PAYMENT_METHOD_CHANGE","Order",id,{
          paymentId:payment.id,from:payment.method,to:input.method,previousInstallments:payment.installments,installments,amount:Number(payment.grossAmount),
          ...(adjustment && { ...adjustment, previousAmount:Number(payment.grossAmount), previousTotal:Number(order.total),
            previousDiscount:Number(order.discountTotal), reason:input.discount?.reason, unit:input.discount?.unit, value:input.discount?.value })
        });
        return {changed:true};
      });
      return NextResponse.json(result);
    }
    const input = updateOrderStatusSchema.parse(body);

    const updated = await prisma.$transaction((tx) =>
      updateOrderStatus(tx, { id, input, session, ipAddress: getClientIp(request) }),
    );
    if (updated.publicToken) refreshPrintQueue();

    return NextResponse.json(updated);
  } catch (error) {
    return handleApiError(error, request);
  }
}
