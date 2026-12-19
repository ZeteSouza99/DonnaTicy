import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { handleApiError, ConflictError, ValidationError } from "@/lib/errors";
import { createAuditLogTx } from "@/lib/audit";
import { parseDateOnly } from "@/lib/date";
import { z } from "@/lib/zod";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requirePermission(request, "financial", "write");
    const { id } = await params;
    const lines = z
      .array(
        z.object({
          due: z.iso.date(),
          amount: z.number().positive().multipleOf(0.01),
        }),
      )
      .min(1)
      .max(120)
      .parse((await request.json()).installments);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invoices WHERE id=${id} FOR UPDATE`;
      const invoice = await tx.invoice.findUniqueOrThrow({
        where: { id },
        include: { payable: true, installmentEntries: true },
      });
      if (invoice.payable || invoice.installmentEntries.length)
        throw new ConflictError("Esta nota já possui conta a pagar.");
      if (
        await tx.financialEntry.count({
          where: {
            type: "EXPENSE",
            invoiceId: null,
            sourceInvoiceId: null,
            documentType: "INVOICE",
            documentNumber: invoice.number,
            deletedAt: null,
            status: { not: "CANCELLED" },
          },
        })
      )
        throw new ConflictError(
          "Existe despesa com este número de documento. Concilie antes de lançar.",
        );
      if (
        lines.reduce((s, i) => s + Math.round(i.amount * 100), 0) !==
        Math.round(Number(invoice.invoiceTotal) * 100)
      )
        throw new ValidationError("As parcelas devem somar o total da nota.");
      await tx.financialEntry.createMany({
        data: lines.map((line, i) => ({
          sourceInvoiceId: id,
          installment: i + 1,
          type: "EXPENSE",
          status: "PENDING",
          category: "Mercadorias/Compras",
          description: `NF ${invoice.number} · ${invoice.supplierName} · parcela ${i + 1}/${lines.length}`,
          amount: line.amount,
          competenceDate: invoice.issueDate,
          dueDate: parseDateOnly(line.due),
          documentType: "INVOICE",
          documentNumber: invoice.number,
        })),
      });
      await createAuditLogTx(
        tx,
        { session },
        "CREATE_PAYABLES",
        "Invoice",
        id,
        { installments: lines.length, total: Number(invoice.invoiceTotal) },
      );
      return { count: lines.length };
    });
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return handleApiError(e, request);
  }
}
