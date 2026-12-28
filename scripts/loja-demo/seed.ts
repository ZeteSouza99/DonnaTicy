/**
 * Demonstração da loja online no PostgreSQL descartável do runner (npm run preview:loja).
 * Nomes e preços vêm do catálogo; as quantidades são fictícias; as fotos são referências CC0 e não mostram os produtos da loja.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../../src/lib/db";
import { saveOnlineStoreSettings } from "../../src/services/online-catalog-service";
import { onlineStoreSettingsSchema } from "../../src/lib/online-store";
import { preparePhoto } from "../../src/services/product-photo-service";
import { createFixture } from "../../tests/integration/fixtures";
import { integrationDatabaseUrl } from "../../tests/integration/database";

interface DemoPiece {
  code: string; name: string; category: string; price: number;
  variants: { color: string; hex: string; size: string; sort: number; extra: number; quantity: number }[];
  photos: { arquivo: string; cor: string | null; autor: string; licenca: string }[];
}

const slug = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");

async function main(): Promise<void> {
  integrationDatabaseUrl();
  const fixture = await createFixture();
  await prisma.user.update({ where: { id: fixture.user.id }, data: { name: "Donna Ticy", mustChangePassword: false } });
  await prisma.location.update({ where: { id: fixture.location.id }, data: { name: "Loja Centro" } });
  const folder = join(process.cwd(), "scripts", "loja-demo");
  const pieces = JSON.parse(await readFile(join(folder, "pecas.json"), "utf8")) as DemoPiece[];

  // Do último para o primeiro: a vitrine mostra antes o que foi atualizado por último.
  for (const piece of pieces.toReversed()) {
    const category = await prisma.category.upsert({
      where: { code: slug(piece.category).toUpperCase() }, update: {},
      create: { code: slug(piece.category).toUpperCase(), name: piece.category, slug: slug(piece.category), stockGroup: "APPAREL" },
    });
    const product = await prisma.product.create({
      data: {
        code: piece.code, name: piece.name, collectionId: fixture.product.collectionId, lineId: fixture.product.lineId, categoryId: category.id,
        technology: [], costPrice: Math.round(piece.price * 40) / 100, basePrice: piece.price, markup: 2.5,
      },
    });
    const colors = new Map<string, string>();
    for (const [index, variant] of piece.variants.entries()) {
      const color = await prisma.color.upsert({
        where: { code: slug(variant.color).toUpperCase() }, update: {},
        create: { code: slug(variant.color).toUpperCase(), name: variant.color, hexValue: variant.hex },
      });
      const size = await prisma.size.upsert({
        where: { code: variant.size.slice(0, 20) }, update: {}, create: { code: variant.size.slice(0, 20), name: variant.size, sortOrder: variant.sort },
      });
      colors.set(variant.color, color.id);
      await prisma.productVariant.create({
        data: {
          productId: product.id, colorId: color.id, sizeId: size.id, sku: `${piece.code.slice(0, 18)}-${index + 1}`, additionalCost: variant.extra,
          stockPositions: { create: { locationId: fixture.location.id, quantity: variant.quantity } },
        },
      });
    }
    for (const [sortOrder, photo] of piece.photos.entries()) {
      await prisma.productPhoto.create({
        data: {
          productId: product.id, colorId: photo.cor ? colors.get(photo.cor) : null, sortOrder,
          ...await preparePhoto(await readFile(join(process.cwd(), "public", "loja-demo", photo.arquivo))),
          credit: `Foto de referência: ${photo.autor}, ${photo.licenca}`,
        },
      });
    }
    await prisma.product.update({ where: { id: product.id }, data: { onlineVisible: true } });
  }
  await saveOnlineStoreSettings(prisma, onlineStoreSettingsSchema.parse({
    enabled: true, pixKey: "demonstracao@example.com", pixName: "DEMONSTRACAO", deliveryFee: 30,
  }));
  console.log("Loja de demonstração: http://127.0.0.1:3100/loja");
  console.log("Sistema: http://127.0.0.1:3100/login (operator@example.test / Integration-only-123)");
  await prisma.$disconnect();
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
