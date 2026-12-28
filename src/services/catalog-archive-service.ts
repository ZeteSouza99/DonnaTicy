import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { createAuditLogTx } from "@/lib/audit";
import type { JwtPayload } from "@/lib/auth";
import { ConflictError, NotFoundError } from "@/lib/errors";

export async function archiveCatalog(ids: string[], kind: "product" | "variant", session: JwtPayload, ipAddress?: string) {
  const keys = [...new Set(ids)].sort();
  return prisma.$transaction(async tx => {
    const products = kind === "product" ? await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM products WHERE id IN (${Prisma.join(keys)}) AND deleted_at IS NULL ORDER BY id FOR UPDATE` : [];
    if (kind === "product" && !products.length) throw new NotFoundError("Produto");
    const filter = kind === "product"
      ? Prisma.sql`product_id IN (${Prisma.join(products.map(p => p.id))})`
      : Prisma.sql`id IN (${Prisma.join(keys)}) AND deleted_at IS NULL`;
    const variants = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM product_variants WHERE ${filter} ORDER BY id FOR UPDATE`;
    if (kind === "variant" && !variants.length) throw new NotFoundError("Variante");
    const variantIds = variants.map(v => v.id);
    const stock = await tx.stockPosition.findFirst({
      where: { variantId: { in: variantIds }, OR: [{ quantity: { gt: 0 } }, { reservedQty: { gt: 0 } }] },
      select: { id: true },
    });
    if (stock) throw new ConflictError("Há saldo físico ou reservado. Destine as peças antes de arquivar.");
    const deletedAt = new Date();
    await tx.productVariant.updateMany({ where: { id: { in: variantIds }, deletedAt: null }, data: { deletedAt } });
    if (products.length) await tx.product.updateMany({ where: { id: { in: products.map(p => p.id) } }, data: { deletedAt } });
    const archived = kind === "product" ? products : variants;
    for (const { id } of archived) {
      await createAuditLogTx(tx, { session, ipAddress }, "DELETE", kind === "product" ? "Product" : "ProductVariant", id);
    }
    return archived.length;
  });
}

/** Uma peça que volta fisicamente precisa voltar a aparecer no estoque da loja. */
export async function restoreReturnedVariants(tx: Prisma.TransactionClient, ids: string[], actor: JwtPayload | null) {
  if (ids.length === 0) return;
  const keys = Prisma.join([...new Set(ids)].sort());
  // Mesma ordem do arquivamento: produto, depois variante. Protege até a reposição confirmar.
  const products = await tx.$queryRaw<{ id: string; archived: boolean }[]>`
    SELECT id, deleted_at IS NOT NULL AS archived FROM products
    WHERE id IN (SELECT product_id FROM product_variants WHERE id IN (${keys}))
    ORDER BY id FOR NO KEY UPDATE`;
  const variants = await tx.$queryRaw<{ id: string; archived: boolean }[]>`
    SELECT id, deleted_at IS NOT NULL AS archived FROM product_variants
    WHERE id IN (${keys}) ORDER BY id FOR NO KEY UPDATE`;
  for (const product of products.filter(p => p.archived)) {
    await tx.product.update({ where: { id: product.id }, data: { deletedAt: null } });
    await createAuditLogTx(tx, { session: actor }, "RESTOCK", "Product", product.id);
  }
  for (const variant of variants.filter(v => v.archived)) {
    await tx.productVariant.update({ where: { id: variant.id }, data: { deletedAt: null } });
    await createAuditLogTx(tx, { session: actor }, "RESTOCK", "ProductVariant", variant.id);
  }
}
