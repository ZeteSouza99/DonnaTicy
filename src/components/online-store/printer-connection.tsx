"use client";

import Link from "next/link";
import { useState } from "react";
import { clientFetch } from "@/lib/client-fetch";
import { RECEIPT_PRINTING } from "@/lib/features";
import { connectOnlineOrders, onlineOrdersConnection } from "@/lib/print";

export function PrinterConnection(): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(connect: boolean): Promise<void> {
    setBusy(true);
    setResult(null);
    try {
      if (connect) {
        const { token } = await clientFetch<{ token: string }>("/api/online-store/printer", { method: "POST" });
        await connectOnlineOrders(token);
        setResult({ ok: true, text: "Impressora conectada. Os pedidos saem sozinhos enquanto este computador estiver ligado." });
        return;
      }
      const status = await onlineOrdersConnection();
      if (!status) setResult({ ok: false, text: "O serviço de impressão deste computador é antigo. Instale a versão 1.4.0." });
      else if (!status.configured) setResult({ ok: false, text: "Este computador ainda não imprime os pedidos do site. Toque em Conectar." });
      else if (status.error) setResult({ ok: false, text: status.error });
      else setResult({ ok: true, text: status.lastCheckAt ? `Funcionando. Última consulta às ${new Date(status.lastCheckAt).toLocaleTimeString("pt-BR")}.` : "Conectada. Aguardando a primeira consulta." });
    } catch (cause) {
      setResult({
        ok: false,
        text: cause instanceof TypeError || (cause instanceof Error && ["TimeoutError", "AbortError"].includes(cause.name))
          ? "O serviço de impressão não respondeu. Abra esta página no computador ligado à impressora."
          : cause instanceof Error ? cause.message : "Não foi possível conectar.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel space-y-4" aria-labelledby="impressora-titulo">
      <h2 id="impressora-titulo" className="panel-title">Impressão dos pedidos</h2>
      <p className="text-sm text-gray-600">Quando a cliente avisa que fez o Pix, a ficha do pedido sai na MP-4200 TH, mesmo com o navegador fechado. Conecte uma vez, no computador da impressora. Ficha que não saiu aparece em <Link className="underline" href="/dashboard/pendencias">Pendências</Link>.</p>
      {!RECEIPT_PRINTING && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">A impressão não está habilitada nesta versão do site.</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary" disabled={busy || !RECEIPT_PRINTING} onClick={() => void run(true)}>Conectar esta impressora</button>
        <button type="button" className="btn-secondary" disabled={busy || !RECEIPT_PRINTING} onClick={() => void run(false)}>Verificar</button>
      </div>
      {result && <p role={result.ok ? "status" : "alert"} className={`rounded-xl p-4 text-sm ${result.ok ? "bg-brand-50 text-brand-800" : "bg-red-50 text-red-700"}`}>{result.text}</p>}
    </section>
  );
}
