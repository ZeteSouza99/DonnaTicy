import Link from "next/link";

export default function StoreNotFound(): React.JSX.Element {
  return (
    <section className="loja-aviso">
      <h1>Não achamos essa página</h1>
      <p>A peça pode ter saído da loja ou o link está incompleto.</p>
      <Link className="loja-botao" href="/loja#pecas">Ver as peças</Link>
    </section>
  );
}
