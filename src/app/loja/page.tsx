import { connection } from "next/server";
import { StoreGate } from "@/components/loja/store-gate";
import { Showcase } from "@/components/loja/showcase";
import { formatBRL } from "@/lib/format";
import { getStoreProducts, getStoreSettings } from "@/services/online-catalog-service";

export default async function StorePage(): Promise<React.JSX.Element> {
  await connection();
  const [products, settings] = await Promise.all([getStoreProducts(), getStoreSettings()]);
  return (
    <StoreGate>
      <section className="loja-capa">
        <svg width="0" height="0" aria-hidden="true">
          <clipPath id="margem" clipPathUnits="objectBoundingBox">
            <path d="M.13 0C.02 .13 .2 .24 .15 .38S-.02 .6 .06 .74 .2 .9 .11 1H1V0z" />
          </clipPath>
          <clipPath id="margem-deitada" clipPathUnits="objectBoundingBox">
            <path d="M0 0V.93C.14 1.03 .26 .87 .42 .9S.66 1.02 .8 .95 .94 .9 1 .93V0z" />
          </clipPath>
        </svg>
        <div className="loja-capa-texto">
          <h1>Pra treinar no calor daqui.</h1>
          <p>Escolha a peça, pague no Pix e receba em casa. Entrega em toda Manaus por {formatBRL(settings.deliveryFee)}.</p>
          <a className="loja-botao loja-botao-claro" href="#pecas">Ver as peças</a>
        </div>
        <div className="loja-capa-rio" aria-hidden="true" />
        <div className="loja-capa-foto" />
      </section>
      <Showcase products={products} />
    </StoreGate>
  );
}
