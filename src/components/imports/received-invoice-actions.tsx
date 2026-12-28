"use client";
import { useState } from "react";
import Link from "next/link";
import { PrintLabelsButton } from "@/components/catalog/print-labels-button";
import { clientFetch } from "@/lib/client-fetch";
type Item = {
  id: string;
  quantity: number;
  sku: string;
  description: string;
  realCost: number;
  previousUnitCost?: number | null;
  variant: {
    sku: string;
    barcode?: string | null;
    additionalCost?: number;
    product: { id?:string; name: string; simple?: boolean; basePrice?: number };
    color: { name: string };
    size: { name: string };
  } | null;
};
type Bill = { due: string; amount: number };
export function ReceivedInvoiceActions({
  invoice,
}: {
  invoice: {
    id: string;
    invoiceTotal: number;
    items: Item[];
    payable?: { id: string } | null;
    installmentEntries?: { id: string; amount: number; status: string }[];
    billingSchedule?: Bill[] | null;
  };
}) {
  const [copies, setCopies] = useState<Record<string, number>>({}),
    [bills, setBills] = useState<Bill[]>(
      invoice.billingSchedule?.length
        ? invoice.billingSchedule
        : [{ due: "", amount: Number(invoice.invoiceTotal) }],
    );
  const [saved, setSaved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [showLabels,setShowLabels]=useState(()=>typeof window!=="undefined" && new URLSearchParams(window.location.search).get("acao")==="etiquetas");
  const [batch, setBatch] = useState(0);
  const labels = invoice.items.flatMap((i) => {
    const v = i.variant,
      n = copies[i.id] ?? i.quantity;
    return v?.barcode && n > 0
      ? [
          {
            productName: v.product.name,
            simple: v.product.simple,
            sku: v.sku,
            barcode: v.barcode,
            colorName: v.color.name,
            sizeName: v.size.name,
            price:
              Number(v.product.basePrice ?? 0) + Number(v.additionalCost ?? 0),
            copies: n,
          },
        ]
      : [];
  });
  const jobs: Array<typeof labels> = [];
  let used = 0;
  for (const label of labels) {
    let left = label.copies;
    while (left > 0) {
      if (!jobs.length || used === 500) {
        jobs.push([]);
        used = 0;
      }
      const n = Math.min(99, 500 - used, left);
      jobs[jobs.length - 1].push({ ...label, copies: n });
      used += n;
      left -= n;
    }
  }
  const selectedBatch = Math.min(batch, Math.max(0, jobs.length - 1));
  return (
    <section className="panel space-y-3">
      <details open={showLabels} onToggle={e=>setShowLabels(e.currentTarget.open)}>
        <summary>Etiquetas e custos desta entrada</summary>
        {invoice.items.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-3 py-1">
            <span>{i.description}</span>
            {i.variant?.barcode ? (
              <label>
                Cópias
                <input
                  aria-label={"Cópias de " + i.sku}
                  type="number"
                  min="0"
                  max={i.quantity}
                  className="w-16 border"
                  value={copies[i.id] ?? i.quantity}
                  onChange={(e) =>
                    setCopies({
                      ...copies,
                      [i.id]: Math.min(
                        i.quantity,
                        Math.max(0, Math.trunc(Number(e.target.value))),
                      ),
                    })
                  }
                />
              </label>
            ) : (
              <span>Sem código para etiqueta</span>
            )}
            {i.previousUnitCost != null &&
              Math.abs(Number(i.previousUnitCost) - Number(i.realCost)) >=
                0.005 && (
                <span>
                  Custo anterior R$ {Number(i.previousUnitCost).toFixed(2)} ·
                  nesta entrada R$ {Number(i.realCost).toFixed(2)} {i.variant?.product.id&&<Link className="underline" href={"/dashboard/catalogo/"+i.variant.product.id}>Revisar preço de venda</Link>}
                </span>
              )}
          </div>
        ))}
        {jobs.length > 1 && (
          <label>
            Lote de impressão
            <select
              value={selectedBatch}
              onChange={(e) => setBatch(Number(e.target.value))}
            >
              {jobs.map((_, idx) => (
                <option key={idx} value={idx}>
                  {idx + 1} de {jobs.length}
                </option>
              ))}
            </select>
          </label>
        )}
        <PrintLabelsButton
          className="btn-secondary"
          labels={jobs[selectedBatch] ?? []}
        >
          Imprimir etiquetas desta entrada
        </PrintLabelsButton>
      </details>
      <details>
        <summary>Conta a pagar desta nota</summary>
        {invoice.payable || invoice.installmentEntries?.length || saved ? (
          <p>
            Conta vinculada à nota.{" "}
            <Link className="underline" href="/dashboard/financeiro">
              Abrir financeiro
            </Link>
          </p>
        ) : (
          <form
            className="space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              try {
                await clientFetch("/api/invoices/" + invoice.id + "/payables", {
                  method: "POST",
                  body: { installments: bills },
                });
                setSaved(true);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Erro no lançamento");
              } finally {
                setBusy(false);
              }
            }}
          >
            {bills.map((b, i) => (
              <div key={i} className="flex gap-2">
                <label>
                  Vencimento {i + 1}
                  <input
                    type="date"
                    required
                    value={b.due}
                    onChange={(e) =>
                      setBills(
                        bills.map((v, k) =>
                          k === i ? { ...v, due: e.target.value } : v,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Valor R$
                  <input
                    required
                    className="w-28"
                    type="number"
                    min=".01"
                    step=".01"
                    value={b.amount || ""}
                    onChange={(e) =>
                      setBills(
                        bills.map((v, k) =>
                          k === i
                            ? { ...v, amount: Number(e.target.value) }
                            : v,
                        ),
                      )
                    }
                  />
                </label>
                {bills.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setBills(bills.filter((_, k) => k !== i))}
                  >
                    Remover
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setBills([...bills, { due: "", amount: 0 }])}
            >
              Adicionar parcela
            </button>
            <button className="btn-primary" disabled={busy}>
              Confirmar conta a pagar
            </button>
            {error && <p role="alert">{error}</p>}
          </form>
        )}
      </details>
    </section>
  );
}
