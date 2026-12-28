import Link from "next/link";
import { BagLink } from "./bag-link";

export function whatsappUrl(phone: string, text?: string): string {
  return `https://wa.me/55${phone}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export function StoreHeader(): React.JSX.Element {
  return (
    <header className="loja-topo">
      <a className="loja-pular" href="#conteudo">Ir para o conteúdo</a>
      <Link href="/loja" className="loja-marca" aria-label="Donna Ticy, página inicial" />
      <nav aria-label="Loja">
        <Link href="/loja#pecas">Peças</Link>
        <BagLink />
      </nav>
    </header>
  );
}

export function StoreFooter({ whatsapp }: { whatsapp: string }): React.JSX.Element {
  return (
    <footer className="loja-rodape">
      <svg className="loja-rodape-onda" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 90V46c120-34 230-38 372-14s214 46 372 30 232-52 372-48 214 34 324 26v50z" />
      </svg>
      <div className="loja-rodape-corpo">
        <div>
          <span className="loja-marca" role="img" aria-label="Donna Ticy" />
          <p>Moda fitness em Manaus.</p>
        </div>
        <ul>
          {whatsapp && <li><a href={whatsappUrl(whatsapp)}>Falar no WhatsApp</a></li>}
          <li><a href="https://www.instagram.com/donnaticy">Instagram @donnaticy</a></li>
        </ul>
        <p className="loja-rodape-legal">
          Compra pela internet pode ser devolvida em até 7 dias depois de receber. Usamos seu nome, celular e endereço só para entregar o pedido.
        </p>
      </div>
    </footer>
  );
}
