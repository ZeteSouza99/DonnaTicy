import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { StoreFooter, StoreHeader } from "@/components/loja/store-chrome";
import { STORE_HOST } from "@/lib/brand";
import { STORE_DEMO } from "@/services/demo-store";
import { getStoreSettings } from "@/services/online-catalog-service";
import "./loja.css";

const archivo = localFont({
  src: "./fonts/archivo.woff2",
  weight: "100 900",
  variable: "--font-archivo",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
});

export const metadata: Metadata = {
  metadataBase: new URL(`https://${STORE_HOST}`),
  title: { default: "Donna Ticy: moda fitness em Manaus", template: "%s · Donna Ticy" },
  description: "Roupa de treino com entrega em toda Manaus. Escolha a peça, pague no Pix e receba em casa.",
  ...(STORE_DEMO && { robots: { index: false, follow: false } }),
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#161c13" };

export default async function StoreLayout({ children }: { children: React.ReactNode }): Promise<React.JSX.Element> {
  await connection();
  const settings = await getStoreSettings();
  return (
    <div className={`loja ${archivo.variable}`}>
      {STORE_DEMO && <p className="loja-demonstracao">Loja de demonstração. Nenhum pedido é cobrado nem entregue, e as fotos são ilustrativas.</p>}
      <StoreHeader />
      <main id="conteudo">
        {children}
      </main>
      <StoreFooter whatsapp={settings.whatsapp} />
    </div>
  );
}
