import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { MAX_UNITS_PER_ITEM } from "@/lib/online-store";
import { getStoreProducts, getStoreSettings } from "@/services/online-catalog-service";

export interface BagQuote {
  deliveryFee: number;
  /** Peças que ainda estão à venda; as que faltarem saíram da loja. */
  items: { variantId: string; code: string; name: string; color: string; size: string; price: number; max: number; photoId: string }[];
}

/** Preço e saldo atuais do que está na sacola, guardada só no navegador da compradora. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const wanted = new Set((request.nextUrl.searchParams.get("v") ?? "").split(",").slice(0, 20));
    const [products, settings] = await Promise.all([getStoreProducts(), getStoreSettings()]);
    const items = products.flatMap((product) => product.variants
      .filter((variant) => wanted.has(variant.id) && variant.available > 0)
      .map((variant) => ({
        variantId: variant.id, code: product.code, name: product.name, size: variant.size, price: variant.price,
        color: product.colors.find((color) => color.id === variant.colorId)?.name ?? "",
        max: Math.min(variant.available, MAX_UNITS_PER_ITEM),
        photoId: (product.photos.find((photo) => photo.colorId === variant.colorId) ?? product.photos[0]).id,
      })));
    const quote: BagQuote = { deliveryFee: settings.deliveryFee, items };
    return NextResponse.json(quote, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleApiError(error, request);
  }
}
