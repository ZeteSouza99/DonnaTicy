"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { BagQuote } from "@/app/api/loja/sacola/route";
import { useApiQuery } from "@/hooks/use-api-query";
import { useCheckoutOperation } from "@/hooks/use-checkout-operation";
import { ApiError } from "@/lib/client-fetch";
import { formatBRL } from "@/lib/format";
import { fromCents, toCents } from "@/lib/money";
import { onlineOrderSchema, productPath } from "@/lib/online-store";
import { saveBag, useBag } from "./bag";
import { ProductPhoto } from "./product-photo";

interface FieldProps {
  name: string;
  label: string;
  error?: string;
  hint?: string;
  optional?: boolean;
  className?: string;
  input?: React.InputHTMLAttributes<HTMLInputElement>;
}

function Field({ name, label, error, hint, optional, className, input }: FieldProps): React.JSX.Element {
  const note = error ?? hint;
  return (
    <div className={`loja-campo ${className ?? ""}`}>
      <label htmlFor={`campo-${name}`}>{label}{optional && <span> (opcional)</span>}</label>
      <input id={`campo-${name}`} name={name} aria-invalid={error ? true : undefined} aria-describedby={note ? `nota-${name}` : undefined} {...input} />
      {note && <p id={`nota-${name}`} className={error ? "loja-erro" : "loja-dica"}>{note}</p>}
    </div>
  );
}

export function Checkout(): React.JSX.Element {
  const router = useRouter();
  const bag = useBag();
  // A consulta só muda quando entra ou sai uma peça, não a cada troca de quantidade.
  const ids = bag.map((item) => item.variantId).sort().join(",");
  const quote = useApiQuery<BagQuote>(ids ? `/api/loja/sacola?v=${encodeURIComponent(ids)}` : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Sem resposta do servidor, o pedido pode já existir: o reenvio usa os mesmos dados e não cria outro.
  const operation = useCheckoutOperation("cliente", "online");

  async function send(input?: unknown): Promise<void> {
    setFailure(null);
    setSending(true);
    try {
      const order = await operation.submit<{ token: string }>(input);
      router.push(`/loja/pedido/${order.token}`);
      saveBag([]);
    } catch (error) {
      setFailure(error instanceof ApiError && error.status < 500 ? error.message : null);
      setSending(false);
      quote.refresh();
    }
  }

  if (operation.pending && !sending) {
    return (
      <section className="loja-aviso">
        <h1>Falta confirmar seu pedido</h1>
        <p role="alert">{failure ?? "A internet falhou bem na hora do envio. Toque abaixo para continuar: o pedido não será duplicado."}</p>
        <button type="button" className="loja-botao" onClick={() => void send()}>Continuar meu pedido</button>
      </section>
    );
  }

  if (bag.length === 0) {
    return (
      <section className="loja-aviso">
        <h1>{sending ? "Abrindo seu pedido" : "Sua sacola está vazia"}</h1>
        {!sending && <><p>Escolha uma peça e ela aparece aqui.</p><Link className="loja-botao" href="/loja#pecas">Ver as peças</Link></>}
      </section>
    );
  }
  if (!quote.data) {
    return (
      <section className="loja-aviso" aria-busy={quote.loading}>
        <h1>Sua sacola</h1>
        {quote.error
          ? <><p role="alert">Não conseguimos carregar as peças. Confira sua internet.</p><button type="button" className="loja-botao" onClick={quote.refresh}>Tentar de novo</button></>
          : <p role="status">Conferindo preço e estoque…</p>}
      </section>
    );
  }

  const available = new Map(quote.data.items.map((item) => [item.variantId, item]));
  const lines = bag.flatMap((item) => {
    const product = available.get(item.variantId);
    return product ? [{ ...product, quantity: Math.min(item.quantity, product.max) }] : [];
  });
  const removed = quote.loading ? 0 : bag.length - lines.length;
  const subtotal = fromCents(lines.reduce((sum, line) => sum + toCents(line.price) * line.quantity, 0));
  const { deliveryFee } = quote.data;
  const total = fromCents(toCents(subtotal) + toCents(deliveryFee));

  function changeQuantity(variantId: string, quantity: number): void {
    saveBag(quantity <= 0
      ? bag.filter((item) => item.variantId !== variantId)
      : bag.map((item) => item.variantId === variantId ? { ...item, quantity } : item));
  }

  function clearError(event: React.FormEvent<HTMLFormElement>): void {
    const { name } = event.target as HTMLInputElement;
    if (errors[name]) setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => field !== name)));
  }

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string): string => String(data.get(name) ?? "");
    const input = {
      name: text("name"), phone: text("phone"),
      address: {
        zipCode: text("zipCode"), street: text("street"), number: text("number"),
        complement: text("complement") || undefined, district: text("district"),
      },
      notes: text("notes") || undefined,
      items: lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
      expectedTotal: total,
    };
    const parsed = onlineOrderSchema.safeParse(input);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path.at(-1))] ??= issue.message;
      setErrors(next);
      const first = [...form.elements].find((element) => element instanceof HTMLInputElement && next[element.name]);
      if (first instanceof HTMLElement) first.focus();
      return;
    }
    setErrors({});
    void send(input);
  }

  return (
    <div className="loja-fechar">
      <section aria-labelledby="sacola-titulo">
        <h1 id="sacola-titulo">Sua sacola</h1>
        {removed > 0 && (
          <p className="loja-alerta" role="status">
            {removed === 1 ? "Uma peça esgotou e não entra no pedido." : `${removed} peças esgotaram e não entram no pedido.`}
          </p>
        )}
        <ul className="loja-linhas">
          {lines.map((line) => (
            <li key={line.variantId}>
              <Link href={productPath(line.code)} aria-hidden="true" tabIndex={-1}><ProductPhoto id={line.photoId} alt="" sizes="96px" /></Link>
              <div>
                <Link href={productPath(line.code)}>{line.name}</Link>
                <p>{line.color}, tamanho {line.size}</p>
                <div className="loja-quantidade" role="group" aria-label={`Quantidade de ${line.name}`}>
                  <button type="button" aria-label={line.quantity === 1 ? "Tirar da sacola" : "Diminuir"} onClick={() => changeQuantity(line.variantId, line.quantity - 1)}>−</button>
                  <span aria-live="polite">{line.quantity}</span>
                  <button type="button" aria-label="Aumentar" disabled={line.quantity >= line.max} onClick={() => changeQuantity(line.variantId, line.quantity + 1)}>+</button>
                </div>
              </div>
              <strong>{formatBRL(fromCents(toCents(line.price) * line.quantity))}</strong>
            </li>
          ))}
        </ul>
        <dl className="loja-conta">
          <div><dt>Peças</dt><dd>{formatBRL(subtotal)}</dd></div>
          <div><dt>Entrega em Manaus</dt><dd>{formatBRL(deliveryFee)}</dd></div>
          <div className="loja-conta-total"><dt>Total</dt><dd>{formatBRL(total)}</dd></div>
        </dl>
      </section>

      <form onSubmit={submit} onChange={clearError} noValidate aria-labelledby="entrega-titulo">
        <h2 id="entrega-titulo">Para onde vai?</h2>
        <Field name="name" label="Nome de quem recebe" error={errors.name} input={{ autoComplete: "name", maxLength: 120 }} />
        <Field name="phone" label="WhatsApp" error={errors.phone} hint="A loja avisa por aqui quando o pedido sair." input={{ type: "tel", autoComplete: "tel-national", inputMode: "tel", placeholder: "92 99999-9999", maxLength: 20 }} />
        <div className="loja-campos">
          <Field name="zipCode" label="CEP" error={errors.zipCode} input={{ autoComplete: "postal-code", inputMode: "numeric", placeholder: "69000-000", maxLength: 9 }} />
          <Field name="district" label="Bairro" error={errors.district} input={{ autoComplete: "address-level3", maxLength: 80 }} />
          <Field name="street" label="Rua ou avenida" error={errors.street} className="loja-campo-inteiro" input={{ autoComplete: "address-line1", maxLength: 120 }} />
          <Field name="number" label="Número" error={errors.number} input={{ maxLength: 20 }} />
          <Field name="complement" label="Complemento" optional error={errors.complement} input={{ autoComplete: "address-line2", placeholder: "Bloco, apto, referência", maxLength: 120 }} />
        </div>
        <Field name="notes" label="Recado para a loja" optional error={errors.notes} input={{ maxLength: 300 }} />
        <div className="loja-pagamento">
          <strong>Pagamento por Pix</strong>
          <p>O código aparece na próxima tela e as peças ficam reservadas para você enquanto isso.</p>
        </div>
        {failure && <p role="alert" className="loja-alerta">{failure}</p>}
        <button className="loja-botao loja-botao-largo" disabled={sending || quote.loading || lines.length === 0}>
          {sending ? "Reservando suas peças…" : `Pagar ${formatBRL(total)} com Pix`}
        </button>
      </form>
    </div>
  );
}
