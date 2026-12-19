"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useApiQuery } from "@/hooks/use-api-query";
import { clientFetch } from "@/lib/client-fetch";
import { formatBRL } from "@/lib/format";
import { CashMovements } from "./cash-movements";
const labels = {
  CASH: "Dinheiro",
  PIX: "Pix",
  DEBIT: "Débito",
  CREDIT: "Crédito",
};
type Method = keyof typeof labels;
type Amounts = Record<Method, number>;
const methods = Object.keys(labels) as Method[];
export default function Closing() {
  const router = useRouter();
  const [day, setDay] = useState(""),
    [opening, setOpening] = useState(""),
    [reason, setReason] = useState(""),
    [values, setValues] = useState<Record<Method, string>>({
      CASH: "",
      PIX: "",
      DEBIT: "",
      CREDIT: "",
    }),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const q = useApiQuery<{
    day: string;
    today: string;
    shift: number;
    revision: number;
    earlierClosings: { id: string; createdAt: string; expected: Amounts; counted: Amounts; reason: string }[];
    openingId: string | null;
    movements: { id: string; kind: string; amount: string; reason: string }[];
    opening: number | null;
    expected: Amounts;
    pendingDeliveries: number;
    pendingRefunds: number;
    saved: {
      id: string;
      expected: Amounts & { opening: number };
      counted: Amounts;
      reason: string;
    } | null;
  }>(
    "/api/financial/closing?" + new URLSearchParams(day ? { day } : {}),
    "no-store",
  );
  const d = day && day !== q.data?.day ? null : q.data;
  const saved = d?.saved;
  const expected = saved?.expected ?? d?.expected;
  return (
    <div className="space-y-4">
      <header className="page-heading">
        <h1>Caixa de vendas</h1>
        <Link className="btn-secondary" href="/dashboard/vendas">Voltar para Vendas</Link>
      </header>
      <label>
        Dia da loja
        <input
          type="date"
          disabled={busy}
          className="field-input"
          value={day || d?.day || ""}
          onChange={(e) => {
            setDay(e.target.value);
            setValues({ CASH: "", PIX: "", DEBIT: "", CREDIT: "" });
            setReason("");
            setError("");
            setOpening("");
          }}
        />
      </label>
      {q.loading && <p role="status">Consultando caixa…</p>}
      {d && d.day !== d.today && !saved && d.opening === null && <p>Nenhuma abertura registrada neste dia.</p>}
      {d && d.day === d.today && (saved || d.opening === null) && (
        <form className="panel grid gap-4" onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          setError("");
          try {
            await clientFetch("/api/financial/closing", {
              method: "PUT", body: saved ? { day: d.day, closingId: saved.id } : { day: d.day, opening: Number(opening) },
            });
            router.replace("/dashboard/vendas");
          } catch (err) {
            setError(err instanceof Error ? err.message : "Falha ao registrar a abertura.");
            q.refresh();
            setBusy(false);
          }
        }}>
          <h2 className="panel-title">{saved ? "Continuar as vendas de hoje" : "Abrir caixa"}</h2>
          {saved ? <p>Ao reabrir, o caixa mantém o troco inicial e as movimentações de hoje.</p> : <label><span className="field-label">Fundo inicial em dinheiro</span>
            <input className="field-input" type="number" required min="0" step=".01" max="99999999"
              value={opening} onChange={e => setOpening(e.target.value)} />
          </label>}
          <button className="btn-primary justify-self-start" disabled={busy || q.loading || !!q.error}>{saved ? "Reabrir caixa" : "Confirmar abertura"}</button>
        </form>
      )}
      {d?.openingId && <CashMovements key={d.openingId} openingId={d.openingId} revision={d.revision} day={d.day}
        editable={!saved && d.day === d.today && !q.loading} movements={d.movements} refresh={q.refresh} />}
      {d && expected && (saved || d.opening !== null) && (
        <form
          className="panel space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await clientFetch("/api/financial/closing", {
                method: "POST",
                body: {
                  day: d.day,
                  shift: d.shift,
                  revision: d.revision,
                  expected: d.expected,
                  counted: Object.fromEntries(
                    methods.map((m) => [m, Number(values[m])]),
                  ),
                  reason,
                },
              });
              q.refresh();
              setError("");
            } catch (e) {
              setError(e instanceof Error ? e.message : "Falha ao fechar.");
              q.refresh();
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2 className="panel-title">{saved ? "Caixa fechado" : "Caixa aberto"}</h2>
          <p>Fundo inicial em dinheiro: <strong>{formatBRL(saved?.expected.opening ?? d.opening ?? 0)}</strong></p>
          <p>
            Entregas aguardando recebimento: {d.pendingDeliveries}. Reembolsos
            pendentes: {formatBRL(d.pendingRefunds)}.
          </p>
          <fieldset disabled={!!saved || busy || q.loading || !!q.error}>
            {methods.map((m) => (
              <div key={m} className="flex flex-wrap items-center gap-3 py-2">
                <strong>{labels[m]}</strong>
                <span>Esperado {formatBRL(expected[m])}</span>
                <label>
                  Conferido em {labels[m]}
                  <input
                    required
                    className="field-input"
                    type="number"
                    step=".01"
                    value={saved?.counted[m] ?? values[m]}
                    onChange={(e) =>
                      setValues({ ...values, [m]: e.target.value })
                    }
                  />
                </label>
                {(saved || values[m]) && (
                  <span>
                    Diferença{" "}
                    {formatBRL(
                      (saved?.counted[m] ?? Number(values[m])) - expected[m],
                    )}
                  </span>
                )}
              </div>
            ))}
            <label>
              Justificativa das diferenças
              <input
                className="field-input"
                value={saved?.reason ?? reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {!saved && (
              <button className="btn-primary">Confirmar fechamento</button>
            )}
          </fieldset>
          {saved && <p>Fechamento registrado.</p>}
        </form>
      )}
      {!!d?.earlierClosings.length && <details className="panel"><summary>Fechamentos anteriores do dia</summary>
        {d.earlierClosings.map(row => <div key={row.id} className="mt-3 border-t pt-2">
          <strong>{new Date(row.createdAt).toLocaleString("pt-BR")}</strong>
          {methods.map(m => <p key={m}>{labels[m]} · Esperado {formatBRL(row.expected[m])} · Conferido {formatBRL(row.counted[m])}</p>)}
          {row.reason && <p>Justificativa: {row.reason}</p>}
        </div>)}
      </details>}
      {(q.error || error) && <p role="alert">{q.error || error}</p>}
    </div>
  );
}
