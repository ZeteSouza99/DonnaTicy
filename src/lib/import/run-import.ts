import { ValidationError } from "@/lib/errors";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { ParsedRow } from "./spreadsheet-parser";

export interface ImportSummary {
  invoicesProcessed: number;
  invoicesCreated: number;
  invoicesUpdated: number;
  productsCreated: number;
  productsUpdated: number;
  variantsCreated: number;
  variantsUpdated: number;
  stockEntered: number;
  totalUnits: number;
  errors: { line: number; sku?: string; message: string }[];
}

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

function slug(s: string): string {
  return String(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 60);
}

const spreadsheetProductCode = (name: string) => slug(name).toUpperCase().slice(0, 40);
const simpleProductError = (sku: string) => `SKU ${sku}: a planilha de grade coincide com um produto simples. Confira o produto e use a entrada por documento para esse cadastro.`;

export async function spreadsheetCatalogErrors(rows: ParsedRow[], db: Prisma.TransactionClient | PrismaClient = prisma) {
  const codes = rows.map(row => spreadsheetProductCode(row.internalName));
  const skus = rows.map(row => row.sku);
  const matchingSku = {in:skus,mode:"insensitive" as const};
  const matches = await db.product.findMany({
    where: {simple:true, OR:[{code:{in:codes,mode:"insensitive"}}, {variants:{some:{sku:matchingSku}}}]},
    select: {code:true, variants:{where:{sku:matchingSku}, select:{sku:true}}},
  });
  const simpleCodes = new Set(matches.map(product=>product.code.toUpperCase()));
  const simpleSkus = new Set(matches.flatMap(product=>product.variants.map(variant=>variant.sku.toUpperCase())));
  return rows.flatMap((row,index) => simpleCodes.has(codes[index]) || simpleSkus.has(row.sku.toUpperCase())
    ? [{line:row.sourceLine??index+2,message:simpleProductError(row.sku)}] : []);
}

function pseudoCnpjFromName(name: string): string {
  // 14 dígitos pseudo-determinísticos (não tenta validar dígito verificador)
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return String(h).padStart(14, "0").slice(0, 14);
}

const SIZE_ORDER: Record<string, number> = {
  PP: 1, P: 2, M: 3, G: 4, GG: 5, XGG: 6,
  "34": 10, "36": 11, "38": 12, "40": 13, "42": 14, "44": 15, "46": 16, "48": 17,
};

const COLOR_HEX: Record<string, string> = {
  PRETO: "#000000", BRANCO: "#FFFFFF", "AZUL MARINHO": "#1B2A4E",
  "AZUL BEBE": "#A6D2EE", VERDE: "#1E7A3A", "VERDE OLIVA": "#5C5A2E",
  "VERDE MILITAR": "#3E422C", VERMELHO: "#C0392B", VINHO: "#5A1F2C",
  TERRA: "#9C5A3C", MARROM: "#5A3924", BEGE: "#D4B896", ROXO: "#5B2A86",
  AMARELO: "#F1C40F", ROSA: "#E48BBA", LILAS: "#B19CD9", CINZA: "#7F8C8D",
};

function hexFor(name: string): string {
  return COLOR_HEX[name.toUpperCase()] ?? "#9CA3AF";
}

// ----------------------------------------------------------------------------
// Executor
// ----------------------------------------------------------------------------

export async function executeImport(rows: ParsedRow[], dryRun = false, db: Prisma.TransactionClient | PrismaClient = prisma, strict = false): Promise<ImportSummary> {
  const summary: ImportSummary = {
    invoicesProcessed: 0,
    invoicesCreated: 0,
    invoicesUpdated: 0,
    productsCreated: 0,
    productsUpdated: 0,
    variantsCreated: 0,
    variantsUpdated: 0,
    stockEntered: 0,
    totalUnits: 0,
    errors: [],
  };

  if (rows.length === 0) return summary;
  const conflicts = await spreadsheetCatalogErrors(rows,db);
  if(strict && conflicts.length) throw new ValidationError(`Linha ${conflicts[0].line}. ${conflicts[0].message}`);
  summary.errors.push(...conflicts);
  const conflictingLines = new Set(conflicts.map(error=>error.line));

  // Localização padrão (estoque destino) — deve existir após reset
  const location = await db.location.findFirst({ where: { type: "STORE", deletedAt: null, isActive: true } });
  if (!location) throw new ValidationError("Cadastre a loja antes de importar.");

  const collection = await db.collection.findFirst({ where: { code: "DEFAULT", deletedAt: null } });
  const line = await db.line.findFirst({ where: { code: "DEFAULT", deletedAt: null } });
  if (!collection || !line) {
    throw new ValidationError("Cadastre coleção e linha com código DEFAULT antes de importar.");
  }

  const invoicesSeen = new Set<string>();
  // Caches em memória para não bater no banco em cada linha
  const categoryCache = new Map<string, string>(); // code -> id
  const colorCache = new Map<string, string>();
  const sizeCache = new Map<string, string>();
  const supplierCache = new Map<string, string>(); // companyName -> id
  const invoiceCache = new Map<string, string>(); // `${number}::${supplierName}` -> invoiceId
  // NFs cujos itens já foram limpos nesta execução (para idempotência sem duplicar)
  const invoicesCleared = new Set<string>();

  for (const [idx, row] of rows.entries()) {
    if (conflictingLines.has(row.sourceLine??idx+2)) continue;
    try {
      const productCode = spreadsheetProductCode(row.internalName);
      const existingProduct = await db.product.findUnique({where:{code:productCode}, select:{simple:true}});
      const existingVariant = await db.productVariant.findUnique({where:{sku:row.sku}, select:{product:{select:{simple:true}}}});
      if (existingProduct?.simple || existingVariant?.product.simple) {
        throw new ValidationError(`Linha ${row.sourceLine??idx+2}. ${simpleProductError(row.sku)}`);
      }
      // ---------- DRY RUN: só simula ----------
      if (dryRun) {
        invoicesSeen.add(row.invoiceNumber);
        summary.totalUnits += row.quantity;
        if (existingVariant) summary.variantsUpdated++;
        else summary.variantsCreated++;
        continue;
      }

      // ---------- 1. Categoria (cache) ----------
      const catCode = slug(row.categoryName).toUpperCase().slice(0, 30) || "GERAL";
      let categoryId = categoryCache.get(catCode);
      if (!categoryId) {
        const existingCategory = await db.category.findFirst({ where: { OR: [{ code: catCode }, { slug: slug(row.categoryName) || "geral" }] } });
        const cat = existingCategory ?? await db.category.upsert({
          where: { code: catCode },
          create: { code: catCode, name: row.categoryName, slug: slug(row.categoryName) || "geral" },
          update: { name: row.categoryName },
        });
        categoryId = cat.id;
        categoryCache.set(catCode, categoryId);
      }

      // ---------- 2. Cor (cache) ----------
      const colorCode = slug(row.colorName).toUpperCase().slice(0, 30) || "INDEFINIDO";
      let colorId = colorCache.get(colorCode);
      if (!colorId) {
        const col = await db.color.upsert({
          where: { code: colorCode },
          create: { code: colorCode, name: row.colorName, hexValue: hexFor(row.colorName) },
          update: { name: row.colorName },
        });
        colorId = col.id;
        colorCache.set(colorCode, colorId);
      }

      // ---------- 3. Tamanho (cache) ----------
      const sizeCode = row.sizeName.toUpperCase().slice(0, 10);
      let sizeId = sizeCache.get(sizeCode);
      if (!sizeId) {
        const sz = await db.size.upsert({
          where: { code: sizeCode },
          create: {
            code: sizeCode,
            name: row.sizeName,
            sortOrder: SIZE_ORDER[sizeCode] ?? 99,
            isPeakSize: ["M", "G", "38", "40"].includes(sizeCode),
          },
          update: {},
        });
        sizeId = sz.id;
        sizeCache.set(sizeCode, sizeId);
      }

      // ---------- 4. Fornecedor (cache) ----------
      let supplierId = supplierCache.get(row.supplierName);
      if (!supplierId) {
        let supplier = await db.supplier.findFirst({
          where: { companyName: row.supplierName, deletedAt: null },
          select: { id: true },
        });
        if (!supplier) {
          supplier = await db.supplier.create({
            data: {
              companyName: row.supplierName,
              cnpj: pseudoCnpjFromName(row.supplierName),
              type: "FABRIC_SUPPLIER",
              isActive: true,
            },
            select: { id: true },
          });
        }
        supplierId = supplier.id;
        supplierCache.set(row.supplierName, supplierId);
      }

      // ---------- 5. Produto (chave: code = slug(internalName)) ----------
      const productData = {
        name: row.internalName,
        description: row.invoiceDescription || null,
        collectionId: collection.id,
        lineId: line.id,
        categoryId,
        composition: null,
        weight: null,
        fabricType: null,
        technology: {},
        costPrice: row.realCost,
        basePrice: row.commercialValue,
        markup: row.commercialValue > 0 && row.realCost > 0 ? row.commercialValue / row.realCost : 1,
      };
      const product = existingProduct
        ? await db.product.update({
            where: { code: productCode },
            data: { ...productData, updatedAt: new Date() },
          })
        : await db.product.create({ data: { code: productCode, ...productData } });
      if (existingProduct) summary.productsUpdated++;
      else summary.productsCreated++;

      // ---------- 6. Variante (chave: sku) ----------
      const variantData = {
        productId: product.id,
        colorId,
        sizeId,
        ncm: row.ncm || null,
        additionalCost: 0,
        isActive: true,
      };
      const variant = existingVariant
        ? await db.productVariant.update({
            where: { sku: row.sku },
            data: { ...variantData, updatedAt: new Date() },
          })
        : await db.productVariant.create({
            data: { sku: row.sku, ...variantData },
          });
      if (existingVariant) summary.variantsUpdated++;
      else summary.variantsCreated++;

      // ---------- 7. Estoque (incrementa) ----------
      await db.stockPosition.upsert({
        where: { variantId_locationId: { variantId: variant.id, locationId: location.id } },
        create: {
          variantId: variant.id,
          locationId: location.id,
          quantity: row.quantity,
        },
        update: { quantity: { increment: row.quantity } },
      });

      // ---------- 8. Movimento ----------
      await db.stockMovement.create({
        data: {
          variantId: variant.id,
          toLocationId: location.id,
          quantity: row.quantity,
          reason: "PURCHASE_RECEIVED",
          referenceType: "INVOICE",
          referenceId: row.invoiceNumber,
          notes: `Importação NF ${row.invoiceNumber} (${row.supplierName})`,
        },
      });

      // ---------- 9. Nota Fiscal (cabeçalho, cache) ----------
      const invoiceCacheKey = `${row.invoiceNumber}::${row.supplierName}`;
      let invoiceId = invoiceCache.get(invoiceCacheKey);
      if (!invoiceId) {
        const existingInvoice = await db.invoice.findFirst({
          where: { number: row.invoiceNumber, supplierName: row.supplierName, series: null },
          select: { id: true },
        });
        const invoice = existingInvoice
          ? await db.invoice.update({
              where: { id: existingInvoice.id },
              data: {
                issueDate: row.invoiceDate,
                description: row.invoiceDescription || null,
                freight: row.freight,
                productsTotal: row.productsTotal,
                invoiceTotal: row.invoiceTotal,
                supplierId,
              },
              select: { id: true },
            })
          : await db.invoice.create({
              data: {
                number: row.invoiceNumber,
                supplierName: row.supplierName,
                supplierId,
                issueDate: row.invoiceDate,
                description: row.invoiceDescription || null,
                freight: row.freight,
                productsTotal: row.productsTotal,
                invoiceTotal: row.invoiceTotal,
              },
              select: { id: true },
            });
        invoiceId = invoice.id;
        invoiceCache.set(invoiceCacheKey, invoiceId);
        if (!existingInvoice) summary.invoicesCreated++;
        else summary.invoicesUpdated++;
        // Idempotência: limpa itens antigos da NF antes de recriar
        if (existingInvoice && !invoicesCleared.has(invoiceId)) {
          await db.invoiceItem.deleteMany({ where: { invoiceId } });
          invoicesCleared.add(invoiceId);
        }
      }

      // ---------- 10. Item da Nota Fiscal ----------
      await db.invoiceItem.create({
        data: {
          invoiceId,
          variantId: variant.id,
          sku: row.sku,
          description: row.invoiceDescription || row.internalName,
          ncm: row.ncm || null,
          cfop: row.cfop || null,
          csosn: row.csosn || null,
          unit: row.unit,
          quantity: row.quantity,
          unitPrice: row.unitPrice,
          totalPrice: row.totalPrice,
          realCost: row.realCost,
          margin: row.margin,
          costMargin: row.costMargin,
          commercialValue: row.commercialValue,
          discount: row.discount,
          icmsBase: row.icmsBase,
          icmsValue: row.icmsValue,
          ipiValue: row.ipiValue,
          icmsRate: row.icmsRate,
          ipiRate: row.ipiRate,
        },
      });

      invoicesSeen.add(row.invoiceNumber);
      summary.totalUnits += row.quantity;
      summary.stockEntered++;
    } catch (e) {
      if (strict) throw e;
      summary.errors.push({
        line: idx + 2, // +2 por causa do header e zero-based
        sku: row.sku,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  summary.invoicesProcessed = invoicesSeen.size;
  return summary;
}
