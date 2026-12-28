import { unstable_cache } from "next/cache";
import type { Prisma } from "@prisma/client";
import { storeDay } from "@/lib/date";
import { prisma } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { variantSalePrice } from "@/lib/money";
import { displayName, displaySize, onlineStoreSettingsSchema, type OnlineStoreSettings } from "@/lib/online-store";
import { STORE_TAG } from "@/lib/store-cache";
import { demoProducts, demoSettings, STORE_DEMO } from "./demo-store";

const SETTINGS_KEY = "online_store";
const CACHE_SECONDS = 60;

export async function loadOnlineStoreSettings(tx: Prisma.TransactionClient = prisma): Promise<OnlineStoreSettings> {
  const row = await tx.setting.findUnique({ where: { key: SETTINGS_KEY } });
  return onlineStoreSettingsSchema.parse(row?.value ?? {});
}

export async function saveOnlineStoreSettings(tx: Prisma.TransactionClient, value: OnlineStoreSettings): Promise<void> {
  await tx.setting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, group: "online_store", value },
    update: { value },
  });
}

export const sellableOnline = {
  deletedAt: null, isActive: true, onlineVisible: true, photos: { some: {} },
} satisfies Prisma.ProductWhereInput;

export interface StoreVariant {
  id: string;
  colorId: string;
  sizeId: string;
  size: string;
  price: number;
  available: number;
}
export interface StoreColor { id: string; name: string; hex: string }
export interface StorePhoto { id: string; colorId: string | null; credit: string | null }
export interface StoreProduct {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: { name: string; slug: string };
  price: number;
  colors: StoreColor[];
  photos: StorePhoto[];
  variants: StoreVariant[];
  available: number;
}

async function loadProducts(): Promise<StoreProduct[]> {
  const today = new Date(`${storeDay(new Date(), serverEnv().APP_TIMEZONE)}T00:00:00Z`);
  const products = await prisma.product.findMany({
    where: sellableOnline,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: {
      id: true, code: true, name: true, onlineDescription: true, basePrice: true,
      category: { select: { name: true, slug: true } },
      photos: { select: { id: true, colorId: true, credit: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      variants: {
        where: { deletedAt: null, isActive: true },
        orderBy: [{ color: { name: "asc" } }, { size: { sortOrder: "asc" } }],
        select: {
          id: true, additionalCost: true,
          color: { select: { id: true, name: true, hexValue: true } },
          size: { select: { id: true, name: true } },
          stockPositions: {
            where: { location: { type: "STORE", isActive: true, deletedAt: null } },
            select: { quantity: true, reservedQty: true },
          },
          lots: { where: { quantity: { gt: 0 }, expiresOn: { lt: today } }, select: { quantity: true } },
        },
      },
    },
  });
  return products.map((product) => {
    const variants = product.variants.map((variant) => ({
      id: variant.id,
      colorId: variant.color.id,
      sizeId: variant.size.id,
      size: displaySize(variant.size.name),
      price: variantSalePrice(product.basePrice, variant.additionalCost),
      // Mesma regra da reserva: unidade de lote vencido não é vendida.
      available: Math.max(0, variant.stockPositions.reduce((sum, position) => sum + position.quantity - position.reservedQty, 0)
        - variant.lots.reduce((sum, lot) => sum + lot.quantity, 0)),
    }));
    const inStock = new Set(variants.filter((variant) => variant.available > 0).map((variant) => variant.colorId));
    const colors = new Map(product.variants.filter((variant) => inStock.has(variant.color.id))
      .map(({ color }) => [color.id, { id: color.id, name: displayName(color.name), hex: color.hexValue }]));
    return {
      id: product.id,
      code: product.code,
      name: displayName(product.name),
      description: product.onlineDescription,
      category: product.category,
      price: Math.min(...(variants.length ? variants.map((variant) => variant.price) : [Number(product.basePrice)])),
      colors: [...colors.values()],
      photos: product.photos,
      variants,
      available: variants.reduce((sum, variant) => sum + variant.available, 0),
    };
  });
}

/** O saldo exibido pode ter até um minuto; a reserva no pedido confere o saldo real. */
export const getStoreProducts = STORE_DEMO ? async () => demoProducts : unstable_cache(loadProducts, ["online-store-products"], { tags: [STORE_TAG], revalidate: CACHE_SECONDS });
export const getStoreSettings = STORE_DEMO ? async () => demoSettings : unstable_cache(() => loadOnlineStoreSettings(), ["online-store-settings"], { tags: [STORE_TAG], revalidate: CACHE_SECONDS });
