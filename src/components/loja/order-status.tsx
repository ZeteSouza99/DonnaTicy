"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { clientFetch } from "@/lib/client-fetch";
import { formatBRL } from "@/lib/format";
import type { OnlineOrderView } from "@/services/online-order-service";
import { whatsappUrl } from "./store-chrome";

const STEPS = ["Pedido feito", "Pix conferido", "Peças separadas", "Saiu para entrega", "Entregue"];
const DONE_STEPS: Record<string, number> = {
  PENDING_PAYMENT: 1, PAID: 2, PICKING: 3, PACKED: 3, SHIPPED: 4, IN_TRANSIT: 4, OUT_FOR_DELIVERY: 4, DELIVERED: 5,
};
const REFRESH_MS = 30_000;

function heading(order: OnlineOrderView): { title: string; text: string } {
  if (order.status === "CANCELLED") {
    return order.paid
      ? { title: "Pedido cancelado", text: "A loja vai devolver o valor pago. Qualquer dúvida, fale com a gente." }
      : { title: "O prazo do Pix acabou", text: "As peças voltaram para a loja. Se você já pagou, mande o comprovante no WhatsApp." };
  }
  if (order.status === "PENDING_PAYMENT") {
    return order.pixReported
      ? { title: "Recebemos seu aviso", text: "A loja está conferindo o Pix. Suas peças continuam reservadas." }
      : { title: "Falta só o Pix", text: "Pague pelo app do seu banco e depois toque em “Já fiz o Pix”." };
  }
  if (order.status === "DELIVERED") return { title: "Pedido entregue", text: "Obrigada pela compra. Bom treino!" };
  if (DONE_STEPS[order.status] === 3) return { title: "Peças separadas", text: "Seu pedido está pronto e sai para entrega em seguida." };
  if (DONE_STEPS[order.status] === 4) return { title: "Está a caminho", text: "Seu pedido saiu para entrega." };
  return { title: "Pix confirmado", text: "A loja está separando suas peças." };
}

function Countdown({ until }: { until: string }): React.JSX.Element | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const update = (): void => setNow(Date.now());
    const first = setTimeout(update, 0);
    const timer = setInterval(update, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, []);
  if (now === null) return null;
  const seconds = Math.max(0, Math.floor((new Date(until).getTime() - now) / 1000));
  const hours = Math.floor(seconds / 3600);
  const clock = [...(hours ? [hours] : []), Math.floor((seconds % 3600) / 60), seconds % 60].map((part) => String(part).padStart(2, "0")).join(":");
  return <p className="loja-prazo">Reservado por mais <strong>{clock}</strong></p>;
}

export function OrderStatus({ order, token }: { order: OnlineOrderView; token: string }): React.JSX.Element {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, text } = heading(order);
  const done = DONE_STEPS[order.status] ?? 0;
  const payable = order.pix !== null && !order.pixReported;
  const live = order.status !== "CANCELLED" && order.status !== "DELIVERED";

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, router]);

  async function copy(): Promise<void> {
    if (!order.pix) return;
    try {
      await navigator.clipboard.writeText(order.pix.payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("Seu navegador não deixou copiar. Selecione o código e copie.");
    }
  }

  async function report(): Promise<void> {
    setSending(true);
    setError(null);
    try {
      await clientFetch(`/api/loja/pedidos/${token}/pix`, { method: "POST" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não conseguimos avisar a loja. Tente de novo.");
    } finally {
      setSending(false);
      router.refresh();
    }
  }

  return (
    <div className="loja-pedido">
      <header>
        <p>Pedido {order.code}</p>
        <h1>{title}</h1>
        <p>{text}</p>
      </header>

      {payable && order.pix && (
        <section className="loja-pix" aria-labelledby="pix-titulo">
          <h2 id="pix-titulo">{formatBRL(order.total)}</h2>
          <Countdown until={order.expiresAt} />
          <div className="loja-pix-qr"><QRCodeSVG value={order.pix.payload} size={208} level="M" title="QR Code do Pix" /></div>
          <p>Para <strong>{order.pix.name}</strong>. Confira esse nome no app do banco antes de pagar.</p>
          <button type="button" className="loja-botao loja-botao-largo" onClick={() => void copy()}>{copied ? "Código copiado" : "Copiar código Pix"}</button>
          <details><summary>Ver o código</summary><code>{order.pix.payload}</code></details>
          <button type="button" className="loja-botao loja-botao-largo loja-botao-guarana" disabled={sending} onClick={() => void report()}>
            {sending ? "Avisando a loja…" : "Já fiz o Pix"}
          </button>
          <p className="loja-dica">A loja só recebe seu pedido depois desse toque.</p>
        </section>
      )}
      {error && <p role="alert" className="loja-alerta">{error}</p>}

      {!payable && order.status !== "CANCELLED" && (
        <ol className="loja-etapas" aria-label="Andamento do pedido">
          {STEPS.map((step, index) => (
            <li key={step} data-estado={index < done ? "feito" : index === done ? "agora" : "depois"} aria-current={index === done ? "step" : undefined}>
              {index === 1 && done === 1 ? "Conferindo o Pix" : step}
            </li>
          ))}
        </ol>
      )}

      <section className="loja-resumo" aria-labelledby="resumo-titulo">
        <h2 id="resumo-titulo">O que você pediu</h2>
        <ul>
          {order.items.map((item) => (
            <li key={item.id}><span>{item.quantity}× {item.name}<small>{item.detail}</small></span><span>{formatBRL(item.total)}</span></li>
          ))}
        </ul>
        <dl className="loja-conta">
          <div><dt>Entrega</dt><dd>{formatBRL(order.deliveryFee)}</dd></div>
          <div className="loja-conta-total"><dt>Total</dt><dd>{formatBRL(order.total)}</dd></div>
        </dl>
        <p><strong>Entregar em</strong><br />{order.address}</p>
      </section>

      <div className="loja-pedido-acoes">
        {order.whatsapp && (
          <a className="loja-botao loja-botao-contorno" href={whatsappUrl(order.whatsapp, `Oi! Sobre o pedido ${order.code} do site (${formatBRL(order.total)}):`)}>
            {order.status === "PENDING_PAYMENT" ? "Mandar comprovante no WhatsApp" : "Falar com a loja"}
          </a>
        )}
        <Link href="/loja#pecas">Ver mais peças</Link>
      </div>
    </div>
  );
}
