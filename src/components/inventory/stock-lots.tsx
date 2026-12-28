"use client";
import { useState } from "react";
import Link from "next/link";
import { useApiQuery } from "@/hooks/use-api-query";
import { useDebounce } from "@/hooks/use-debounce";
import { Pagination } from "@/components/ui/pagination";
type Lot = {
  id: string;
  code: string;
  expiresOn: string;
  quantity: number;
  variant: { sku: string; product: { name: string; saleUnit: string } };
  allocations: {
    quantity: number;
    movement: {
      reason: string;
      referenceId: string | null;
      referenceType: string | null;
      createdAt: string;
    };
  }[];
};
export default function Lots({ initialId }: { initialId: string }) {
  const [id, setId] = useState(initialId),
    [term, setTerm] = useState(""),
    [page, setPage] = useState(1);
  const search = useDebounce(term, 250);
  const q = useApiQuery<{ data: Lot[]; totalPages: number }>(
    "/api/inventory/lots?" +
      new URLSearchParams({ id, search, page: String(page) }),
    "no-store",
  );
  return (
    <div className="space-y-4">
      <h1>Lotes e validade</h1>
      <input
        aria-label="Buscar lote ou produto"
        className="field-input"
        placeholder="Lote, produto ou SKU"
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setId("");
          setPage(1);
        }}
      />
      {id && <button onClick={() => setId("")}>Ver todos os lotes</button>}
      {q.data?.data.map((l) => (
        <details key={l.id} className="panel">
          <summary>
            {l.variant.product.name} · lote {l.code} · validade{" "}
            {l.expiresOn.slice(0, 10)} · {l.quantity}{" "}
            {l.variant.product.saleUnit}
          </summary>
          <p>SKU {l.variant.sku}</p>
          <h2>Últimas movimentações rastreadas</h2>
          {l.allocations.map((a, i) => (
            <p key={i}>
              {new Date(a.movement.createdAt).toLocaleString("pt-BR")} ·{" "}
              {a.quantity < 0 ? "Reposição" : "Saída"} de {Math.abs(a.quantity)}{" "}
              {a.movement.referenceType === "Order" &&
                a.movement.referenceId && (
                  <Link
                    className="underline"
                    href={"/dashboard/vendas/" + a.movement.referenceId}
                  >
                    Abrir pedido
                  </Link>
                )}
            </p>
          ))}
        </details>
      ))}
      {q.data && !q.data.data.length && <p>Nenhum lote encontrado.</p>}
      {q.data && (
        <Pagination
          page={page}
          totalPages={q.data.totalPages}
          onPageChange={setPage}
        />
      )}
      <p role="alert">{q.error}</p>
    </div>
  );
}
