"use client";
import Link from "next/link";
import { useApiQuery } from "@/hooks/use-api-query";
const sections = {
  pix: "Pedidos do site: conferir Pix",
  unprinted: "Pedidos do site que não saíram na impressora",
  deliveries: "Entregas a receber",
  refunds: "Reembolsos pendentes",
  due: "Contas vencidas ou vencendo hoje",
  imports: "Importações para revisar",
  lots: "Lotes vencidos ou a vencer em 30 dias",
};
type Queue = keyof typeof sections;
type Row = { label: string; detail: string; href: string };
export default function PendenciasPage() {
  const q = useApiQuery<
    Record<Queue, Row[]> & {
      last: {
        at: string;
        ok: boolean;
        tasks: Record<string, number | null>;
      } | null;
    }
  >("/api/dashboard/pending", "no-store");
  return (
    <section className="panel space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Pendências de hoje</h1>
        <button className="btn-secondary" onClick={q.refresh} disabled={q.loading}>Atualizar pendências</button>
      </div>
      {q.loading && <p role="status">Carregando pendências…</p>}
      {q.error && <p role="alert">{q.error}</p>}
      {q.data &&
        (Object.keys(sections) as Queue[]).map((k) => (
          <details key={k}>
            <summary>
              {sections[k]} ({q.data![k].length})
            </summary>
            {q.data![k].length ? (
              q.data![k].map((r, i) => (
                <Link className="block py-1 underline" key={i} href={r.href}>
                  {r.label} · {r.detail}
                </Link>
              ))
            ) : (
              <p>Nenhuma pendência.</p>
            )}
          </details>
        ))}
      {q.data && (
        <p className="text-xs">
          {q.data.last
            ? "Manutenção em " +
              new Date(q.data.last.at).toLocaleString("pt-BR") +
              (q.data.last.ok
                ? " · concluída"
                : " · falhas: " +
                  Object.entries(q.data.last.tasks)
                    .filter(([, v]) => v === null)
                    .map(([k]) => k)
                    .join(", "))
            : "Aguardando o primeiro registro da manutenção."}
        </p>
      )}
    </section>
  );
}
