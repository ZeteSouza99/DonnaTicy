import { randomBytes } from "node:crypto";
import pieces from "../../scripts/loja-demo/pecas.json";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { fromCents, toCents, variantSalePrice } from "@/lib/money";
import { DEMO_PHOTO_PREFIX, displayName, displaySize, onlineStoreSettingsSchema, type OnlineOrderInput, type OnlineStoreSettings } from "@/lib/online-store";
import { z } from "@/lib/zod";
import type { StoreProduct } from "./online-catalog-service";
import type { OnlineOrderView } from "./online-order-service";

/**
 * Demonstração pública da loja (STORE_DEMO=true): peças de exemplo e compra simulada até a entrega.
 * Nada daqui lê ou grava no banco; o pedido fica em um cookie do próprio navegador.
 */
export const STORE_DEMO = process.env.STORE_DEMO === "true";
export const DEMO_COOKIE = "loja_demonstracao";
export const DEMO_COOKIE_SECONDS = 86_400;

export const demoSettings: OnlineStoreSettings = {
  ...onlineStoreSettingsSchema.parse({}), enabled: true, pixName: "DEMONSTRACAO",
};

const slug = (text: string): string => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-");

export const demoProducts: StoreProduct[] = pieces.map((piece, pieceIndex) => {
  const variants = piece.variants.map((variant, index) => ({
    id: `demo-${pieceIndex}-${index}`,
    colorId: slug(variant.color),
    sizeId: slug(variant.size),
    size: displaySize(variant.size),
    price: variantSalePrice(piece.price, variant.extra),
    available: variant.quantity,
  }));
  const inStock = new Set(variants.filter((variant) => variant.available > 0).map((variant) => variant.colorId));
  const colors = new Map(piece.variants.map((variant) => ({ id: slug(variant.color), name: displayName(variant.color), hex: variant.hex }))
    .filter((color) => inStock.has(color.id)).map((color) => [color.id, color]));
  return {
    id: `demo-${pieceIndex}`,
    code: piece.code,
    name: displayName(piece.name),
    description: null,
    category: { name: piece.category, slug: slug(piece.category) },
    price: Math.min(...variants.map((variant) => variant.price)),
    colors: [...colors.values()],
    photos: piece.photos.map((photo) => ({
      id: DEMO_PHOTO_PREFIX + photo.arquivo, colorId: photo.cor && slug(photo.cor), credit: `Foto ilustrativa: ${photo.autor}, ${photo.licenca}`,
    })),
    variants,
    available: variants.reduce((sum, variant) => sum + variant.available, 0),
  };
});

const demoOrderSchema = z.object({
  token: z.string(),
  code: z.string(),
  items: z.array(z.object({ variantId: z.string(), quantity: z.number() })),
  address: z.string(),
  placedAt: z.number(),
  reportedAt: z.number().nullable(),
});
type DemoOrder = z.infer<typeof demoOrderSchema>;

function parseOrder(cookie: string | undefined, token: string): DemoOrder | null {
  try {
    const order = demoOrderSchema.parse(JSON.parse(cookie ?? ""));
    return order.token === token ? order : null;
  } catch {
    return null;
  }
}

function lines(items: DemoOrder["items"]) {
  return items.map((item) => {
    const product = demoProducts.find((option) => option.variants.some((variant) => variant.id === item.variantId));
    const variant = product?.variants.find((option) => option.id === item.variantId);
    if (!product || !variant || variant.available < item.quantity) throw new ConflictError("Uma peça da sacola saiu da loja. Volte à sacola e confira.");
    return {
      id: variant.id,
      quantity: item.quantity,
      total: fromCents(toCents(variant.price) * item.quantity),
      name: product.name,
      detail: `${product.colors.find((color) => color.id === variant.colorId)?.name}, tamanho ${variant.size}`,
    };
  });
}

/** O endereço volta só para o navegador que o digitou; nome e celular nem são guardados. */
export function placeDemoOrder(input: OnlineOrderInput, now = Date.now()): { token: string; cookie: string } {
  lines(input.items);
  const token = randomBytes(20).toString("hex");
  const order: DemoOrder = {
    token,
    code: `DEMO-${token.slice(0, 6).toUpperCase()}`,
    items: input.items,
    address: [`${input.address.street}, ${input.address.number}`, input.address.complement, input.address.district].filter(Boolean).join(" · "),
    placedAt: now,
    reportedAt: null,
  };
  return { token, cookie: JSON.stringify(order) };
}

export function reportDemoPix(cookie: string | undefined, token: string, now = Date.now()): string {
  const order = parseOrder(cookie, token);
  if (!order) throw new NotFoundError("Pedido");
  return JSON.stringify({ ...order, reportedAt: order.reportedAt ?? now });
}

/** Segundos após "Já fiz o Pix" em que cada etapa acontece sozinha; a página se atualiza a cada 30. */
const STEPS = [[115, "DELIVERED"], [85, "OUT_FOR_DELIVERY"], [55, "PICKING"], [25, "PAID"]] as const;

export function getDemoOrder(cookie: string | undefined, token: string, now = Date.now()): OnlineOrderView | null {
  const order = parseOrder(cookie, token);
  if (!order) return null;
  const items = lines(order.items);
  const expiresAt = order.placedAt + demoSettings.pixMinutes * 60_000;
  const elapsed = order.reportedAt === null ? -1 : (now - order.reportedAt) / 1000;
  const reached = STEPS.find(([seconds]) => elapsed >= seconds)?.[1];
  const status = reached ?? (order.reportedAt === null && now > expiresAt ? "CANCELLED" : "PENDING_PAYMENT");
  const subtotal = fromCents(items.reduce((sum, item) => sum + toCents(item.total), 0));
  return {
    code: order.code,
    status,
    placedAt: new Date(order.placedAt).toISOString(),
    paid: reached !== undefined,
    pixReported: order.reportedAt !== null,
    expiresAt: new Date(expiresAt).toISOString(),
    subtotal,
    discount: 0,
    deliveryFee: demoSettings.deliveryFee,
    total: fromCents(toCents(subtotal) + toCents(demoSettings.deliveryFee)),
    address: order.address,
    items,
    whatsapp: demoSettings.whatsapp,
    // Texto comum, que nenhum banco aceita: ninguém paga por engano.
    pix: status === "PENDING_PAYMENT" ? { name: demoSettings.pixName, payload: "DEMONSTRACAO DONNA TICY - ESTE CODIGO NAO E UM PIX" } : null,
  };
}
