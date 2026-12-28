import type { Prisma } from "@prisma/client";
import { barcodeCandidate } from "@/lib/barcode";
import { ValidationError } from "@/lib/errors";

/**
 * Gera um EAN-13 interno único para a variante.
 * Parte da semente derivada do código interno e incrementa até não colidir —
 * tanto com o banco quanto com os códigos já gerados nesta requisição.
 */
export async function generateUniqueBarcode(
  tx: Prisma.TransactionClient,
  seedBase: string,
  offset: number,
  taken: Set<string> = new Set(),
): Promise<string> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const candidate = barcodeCandidate(seedBase, offset + attempt);
    if (taken.has(candidate)) continue;
    const exists = await tx.productVariant.findUnique({ where: { barcode: candidate }, select: { id: true } });
    if (!exists) {
      taken.add(candidate);
      return candidate;
    }
  }
  throw new ValidationError("Não foi possível gerar um código de barras único. Use outro código interno.");
}
