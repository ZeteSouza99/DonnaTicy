import { getStoreSettings } from "@/services/online-catalog-service";

/** Fecha só a vitrine e a compra: quem já pediu continua acompanhando e pagando pelo link do pedido. */
export async function StoreGate({ children }: { children: React.ReactNode }): Promise<React.ReactNode> {
  if ((await getStoreSettings()).enabled) return children;
  return (
    <section className="loja-aviso">
      <h1>A loja abre em breve</h1>
      <p>Estamos arrumando as araras. Enquanto isso, veja as novidades no Instagram.</p>
      <a className="loja-botao" href="https://www.instagram.com/donnaticy">Abrir @donnaticy</a>
    </section>
  );
}
