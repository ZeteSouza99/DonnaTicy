"use client";
import { useSessionUser } from "@/components/layout/session-context";
import { useEffect, useRef, useState } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { clientFetch, ApiError } from "@/lib/client-fetch";
import { Pagination } from "@/components/ui/pagination";
type Count = {
  id: string;
  startedAt: string;
  completedAt: string | null;
  appliedAt: string | null;
  totalItems: number;
  countedItems: number;
  discrepancies: number;
};
export default function Counts() {
  const list = useApiQuery<{ data: Count[] }>(
    "/api/inventory/counts?limit=100",
  );
  const stores = useApiQuery<{ data: { id: string; name: string }[] }>(
    "/api/inventory/locations",
  );
  const [id, setId] = useState(""),
    [page, setPage] = useState(1),
    [code, setCode] = useState(""),
    [qty, setQty] = useState("1"),
    [zero, setZero] = useState(false),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState("");
  const storageKey = "donnaticy.count.pending." + useSessionUser().id;
  const [recovering, setRecovering] = useState(false);
  const gate = useRef(false),
    retry = useRef<{ body: string; key: string } | null>(null);
  // Restore the same idempotency key after a page reload and an uncertain response.
  useEffect(() => {
    try {
      const op = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      if (op?.key && op.body) {
        const prior = JSON.parse(op.body);
        retry.current = op;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a pending write after hydration
        setId(prior.id);
        setRecovering(true);
      }
    } catch {}
  }, [storageKey]);
  const q = useApiQuery<
    Count & {
      totalPages: number;
      items: {
        id: string;
        expectedQty: number;
        countedQty: number | null;
        divergence: number | null;
        variant?: { sku: string; product: { name: string } };
      }[];
    }
  >(id ? "/api/inventory/counts/" + id + "?page=" + page : null, "no-store");
  async function act(body: object) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    try {
      const raw = JSON.stringify({ id, body });
      if (retry.current && retry.current.body !== raw)
        throw new Error("Repita a última operação para confirmar o resultado.");
      retry.current ??= { body: raw, key: crypto.randomUUID() };
      sessionStorage.setItem(storageKey, JSON.stringify(retry.current));
      const r = await clientFetch<{ message: string }>(
        "/api/inventory/counts/" + id + "/review",
        {
          method: "POST",
          headers: { "Idempotency-Key": retry.current.key },
          body,
        },
      );
      retry.current = null;
      sessionStorage.removeItem(storageKey);
      setRecovering(false);
      setMsg(r.message);
      setCode("");
      q.refresh();
      list.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        retry.current = null;
        sessionStorage.removeItem(storageKey);
      }
      setRecovering(!!retry.current);
      setMsg(e instanceof Error ? e.message : "Falha ao conferir.");
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <h1>Contagem física</h1>
      {recovering && (
        <button
          className="btn-secondary"
          disabled={busy}
          onClick={() => {
            if (retry.current) void act(JSON.parse(retry.current.body).body);
          }}
        >
          Verificar última operação
        </button>
      )}
      <button
        className="btn-primary"
        disabled={busy || recovering || !stores.data?.data.length}
        onClick={async () => {
          setBusy(true);
          try {
            const c = await clientFetch<Count>("/api/inventory/counts", {
              method: "POST",
              body: { locationId: stores.data!.data[0].id },
            });
            setId(c.id);
            setPage(1);
            list.refresh();
          } catch (e) {
            setMsg(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Abrir contagem da loja
      </button>
      <label>
        Contagens
        <select
          className="field-input"
          disabled={busy || recovering}
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            setPage(1);
            setZero(false);
          }}
        >
          <option value="">Selecione</option>
          {list.data?.data.map((c) => (
            <option key={c.id} value={c.id}>
              {new Date(c.startedAt).toLocaleString("pt-BR")} ·{" "}
              {c.appliedAt
                ? "Aplicada"
                : c.completedAt
                  ? "Em revisão"
                  : "Aberta"}
            </option>
          ))}
        </select>
      </label>
      {q.data && !q.loading && (
        <section className="panel space-y-3">
          <p>
            {q.data.countedItems} de {q.data.totalItems} itens contados
          </p>
          {!q.data.completedAt ? (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void act({ action: "scan", code, quantity: Number(qty) });
                }}
              >
                <label>
                  Ler EAN ou SKU
                  <input
                    className="field-input"
                    required
                    disabled={busy}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <label>
                  Quantidade lida
                  <input
                    type="number"
                    min="1"
                    required
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                  />
                </label>
                <button className="btn-secondary" disabled={busy}>
                  Somar leitura
                </button>
              </form>
              <label>
                <input
                  type="checkbox"
                  checked={zero}
                  onChange={(e) => setZero(e.target.checked)}
                />{" "}
                Conferi a loja inteira e autorizo considerar zero os itens não
                lidos.
              </label>
              <button
                className="btn-secondary"
                disabled={busy}
                onClick={() => act({ action: "finish", zeroUncounted: zero })}
              >
                Encerrar para revisão
              </button>
            </>
          ) : (
            !q.data.appliedAt && (
              <button
                className="btn-primary"
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      "Aplicar ao estoque as divergências desta contagem?",
                    )
                  )
                    void act({ action: "apply" });
                }}
              >
                Aprovar ajustes ({q.data.discrepancies})
              </button>
            )
          )}
          <table className="w-full">
            <thead>
              <tr>
                {["SKU", "Esperado", "Contado", "Diferença"].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((i) => (
                <tr key={i.id}>
                  <td>{i.variant?.sku}</td>
                  <td>{q.data?.completedAt ? i.expectedQty : "—"}</td>
                  <td>{i.countedQty ?? "—"}</td>
                  <td>{q.data?.completedAt ? (i.divergence ?? "—") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination
            page={page}
            totalPages={q.data.totalPages}
            onPageChange={setPage}
          />
        </section>
      )}
      <p role="status">{msg || q.error || list.error || stores.error}</p>
    </div>
  );
}
