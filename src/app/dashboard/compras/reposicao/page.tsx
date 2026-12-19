"use client";
import { useState } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { clientFetch } from "@/lib/client-fetch";
type Row = {
  variantId: string;
  locationId: string;
  sku: string;
  name: string;
  supplierId: string | null;
  supplier: string | null;
  suggested: number;
  available: number;
  ordered: number;
  minimum: number;
  unit: string;
};
export default function Restock() {
  const q = useApiQuery<{
    suggestions: Row[];
    active: {
      id: string;
      supplier: { companyName: string };
      variant: { sku: string };
      status: string;
      quantity: number;
      received: number;
    }[];
  }>("/api/purchasing/restock", "no-store");
  const suppliers = useApiQuery<{
    data: { id: string; companyName: string }[];
  }>("/api/purchasing/suppliers?limit=500");
  const [filter, setFilter] = useState(""),
    [qty, setQty] = useState<Record<string, string>>({}),
    [vendor, setVendor] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function act(body: unknown) {
    setBusy(true);
    try {
      await clientFetch("/api/purchasing/restock", { method: "POST", body });
      q.refresh();
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <h1>Reposição por fornecedor</h1>
      <label>
        Fornecedor
        <select
          className="field-input"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">Todos</option>
          <option value="none">Sem fornecedor identificado</option>
          {suppliers.data?.data.map((s) => (
            <option key={s.id} value={s.id}>
              {s.companyName}
            </option>
          ))}
        </select>
      </label>
      <section className="panel">
        <h2>Rascunhos e encomendas</h2>
        {q.data?.active.map((a) => (
          <div className="flex flex-wrap gap-2 py-1" key={a.id}>
            {a.supplier.companyName} · {a.variant.sku} · {a.received}/
            {a.quantity} recebidos{" "}
            {a.status === "DRAFT" ? (
              <button
                className="btn-secondary"
                disabled={busy}
                onClick={() => act({ action: "order", id: a.id })}
              >
                Marcar encomendado
              </button>
            ) : (
              "Encomendado"
            )}
            <button
              disabled={busy}
              onClick={() => act({ action: "cancel", id: a.id })}
            >
              Cancelar saldo
            </button>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>Sugestões por SKU</h2>
        {q.data?.suggestions
          .filter((r) => !filter || (r.supplierId ?? "none") === filter)
          .map((r) => (
            <div
              key={r.variantId}
              className="grid gap-2 border-b py-2 md:grid-cols-4"
            >
              <span>
                {r.name} · {r.sku}
              </span>
              <span>
                Disponível {r.available} · mínimo {r.minimum} · em reposição{" "}
                {r.ordered}
              </span>
              <select
                aria-label={"Fornecedor de " + r.sku}
                value={vendor[r.variantId] ?? r.supplierId ?? ""}
                onChange={(e) =>
                  setVendor({ ...vendor, [r.variantId]: e.target.value })
                }
              >
                <option value="">Selecione fornecedor</option>
                {suppliers.data?.data.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.companyName}
                  </option>
                ))}
              </select>
              <div>
                <input
                  aria-label={"Encomendar " + r.sku}
                  className="w-16 border"
                  type="number"
                  min="1"
                  value={qty[r.variantId] ?? r.suggested}
                  onChange={(e) =>
                    setQty({ ...qty, [r.variantId]: e.target.value })
                  }
                />
                <button
                  disabled={
                    busy ||
                    !(vendor[r.variantId] ?? r.supplierId) ||
                    !Number(qty[r.variantId] ?? r.suggested)
                  }
                  onClick={() =>
                    act({
                      action: "draft",
                      variantId: r.variantId,
                      locationId: r.locationId,
                      supplierId: vendor[r.variantId] ?? r.supplierId,
                      quantity: Number(qty[r.variantId] ?? r.suggested),
                    })
                  }
                >
                  Criar rascunho
                </button>
              </div>
            </div>
          ))}
      </section>
      {(q.error || error) && <p role="alert">{q.error || error}</p>}
    </div>
  );
}
