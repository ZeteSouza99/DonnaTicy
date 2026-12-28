import { NextRequest, NextResponse } from "next/server";
import { z } from "@/lib/zod";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { ConflictError, handleApiError, NotFoundError } from "@/lib/errors";
import { parseDateOnly } from "@/lib/date";
import { createAuditLogTx, getClientIp } from "@/lib/audit";

export const runtime = "nodejs";

const updateInvoiceEntrySchema = z.object({
  issueDate: z.iso.date().optional(),
  description: z.string().trim().max(200).optional(),
  productsTotal: z.number().nonnegative().multipleOf(0.01).optional(),
  freight: z.number().nonnegative().multipleOf(0.01).optional(),
});

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await requirePermission(request, "invoices", "read");
    const { id } = await params;

    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: {
        payable:{select:{id:true}},installmentEntries:{where:{deletedAt:null},select:{id:true,amount:true,dueDate:true,status:true},orderBy:{installment:"asc"}},
        supplier: { select: { id: true, companyName: true, cnpj: true } },
        items: {
          include: {
            variant: {
              select: {
                id: true,
                sku:true, barcode:true, additionalCost:true,
                product: { select: { id:true,name:true,code:true,simple:true,basePrice:true } },
                color: { select: { name: true, hexValue: true } },
                size: { select: { name: true } },
              },
            },
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!invoice) {
      return NextResponse.json({ error: "Nota fiscal não encontrada" }, { status: 404 });
    }

    return NextResponse.json(invoice);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "invoices", "write");
    const { id } = await params;
    const input = updateInvoiceEntrySchema.parse(await request.json());

    const invoice = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.invoice.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError("Nota fiscal");

      const productsTotal = input.productsTotal ?? Number(existing.productsTotal);
      const freight = input.freight ?? Number(existing.freight);
      const issueDate = input.issueDate ? parseDateOnly(input.issueDate) : existing.issueDate;
      const amountsChanged = !existing.productsTotal.equals(productsTotal) || !existing.freight.equals(freight);
      const dateChanged = issueDate.getTime() !== existing.issueDate.getTime();
      const invoiceTotal = amountsChanged ? productsTotal + freight : Number(existing.invoiceTotal);
      if((amountsChanged || dateChanged) && await tx.financialEntry.count({where:{sourceInvoiceId:id}}))throw new ConflictError("A nota já tem parcelas vinculadas. Faça uma conciliação financeira antes de alterar o valor ou a data.");
      if (existing.supplierName === "Entrada manual" && existing.number.startsWith("ENT-")) {
        await tx.$queryRaw`SELECT id FROM financial_entries WHERE invoice_id = ${id} FOR UPDATE`;
        const payable = await tx.financialEntry.findUnique({ where: { invoiceId: id } });
        if (!payable || payable.deletedAt) throw new ConflictError("Concilie o vínculo da despesa desta nota antes de editar.");
        if ((amountsChanged || dateChanged) && payable.status !== "PENDING") {
          throw new ConflictError("Despesa já liquidada ou cancelada. Registre um ajuste financeiro explícito.");
        }
        if (payable.status === "PENDING") {
          await tx.financialEntry.update({ where: { id: payable.id }, data: {
            amount: invoiceTotal,
            ...(dateChanged && { competenceDate: issueDate, dueDate: issueDate }),
            ...(input.description !== undefined && { description: input.description || `Entrada NF ${existing.number}` }),
          } });
        }
      }
      const updated = await tx.invoice.update({ where: { id }, data: {
        issueDate, productsTotal, freight, invoiceTotal,
        ...(input.description !== undefined && { description: input.description || null }),
      } });
      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "UPDATE", "Invoice", id, input);
      return updated;
    });
    return NextResponse.json(invoice);
  } catch (error) {
    return handleApiError(error);
  }
}
