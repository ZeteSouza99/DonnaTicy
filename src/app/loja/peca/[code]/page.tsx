import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { StoreGate } from "@/components/loja/store-gate";
import { ProductDetail } from "@/components/loja/product-detail";
import { formatBRL } from "@/lib/format";
import { photoUrl } from "@/lib/online-store";
import { getStoreProducts, getStoreSettings, type StoreProduct } from "@/services/online-catalog-service";

interface PageProps { params: Promise<{ code: string }> }

async function findProduct(params: PageProps["params"]): Promise<StoreProduct | undefined> {
  await connection();
  const code = decodeURIComponent((await params).code).toLowerCase();
  return (await getStoreProducts()).find((product) => product.code.toLowerCase() === code);
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const product = await findProduct(params);
  if (!product) return { title: "Peça não encontrada" };
  return {
    title: product.name,
    description: `${product.name} por ${formatBRL(product.price)}, com entrega em Manaus.`,
    openGraph: { images: [photoUrl(product.photos[0].id)] },
  };
}

export default async function ProductPage({ params }: PageProps): Promise<React.JSX.Element> {
  const product = await findProduct(params);
  if (!product) notFound();
  const settings = await getStoreSettings();
  return (
    <StoreGate><div className="loja-peca">
      <Link href="/loja#pecas" className="loja-voltar">Todas as peças</Link>
      <ProductDetail product={product} deliveryFee={settings.deliveryFee} />
    </div></StoreGate>
  );
}
