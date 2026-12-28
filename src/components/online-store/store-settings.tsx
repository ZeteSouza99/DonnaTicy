"use client";

import { useState } from "react";
import { ErrorMessage } from "@/components/ui/feedback";
import { useApiQuery } from "@/hooks/use-api-query";
import { clientFetch } from "@/lib/client-fetch";
import { onlineStoreSettingsSchema, type OnlineStoreSettings } from "@/lib/online-store";

export function StoreSettings(): React.JSX.Element {
  const saved = useApiQuery<OnlineStoreSettings>("/api/online-store/settings");
  const [draft, setDraft] = useState<OnlineStoreSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const form = draft ?? saved.data;
  if (!form) return saved.error ? <ErrorMessage message={saved.error} onRetry={saved.refresh} /> : <section className="panel" role="status">Carregando a loja…</section>;

  const change = (patch: Partial<OnlineStoreSettings>): void => { setDraft({ ...form, ...patch }); setMessage(""); };

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    const parsed = onlineStoreSettingsSchema.safeParse(form);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    setBusy(true);
    setError(null);
    try {
      setDraft(await clientFetch<OnlineStoreSettings>("/api/online-store/settings", { method: "PUT", body: parsed.data }));
      setMessage(parsed.data.enabled ? "Salvo. A loja está aberta." : "Salvo. A loja está fechada para o público.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel space-y-5" onSubmit={save}>
      <h2 className="panel-title">Recebimento e entrega</h2>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={form.enabled} onChange={(event) => change({ enabled: event.target.checked })} />
        <span><strong>Loja aberta</strong><br />Desmarque para mostrar só o aviso “A loja abre em breve”.</span>
      </label>
      <div className="grid gap-4 md:grid-cols-2">
        <label><span className="field-label">Chave Pix que recebe as vendas</span>
          <input className="field-input" value={form.pixKey} maxLength={77} onChange={(event) => change({ pixKey: event.target.value })} />
          <span className="field-hint block">Celular com +55. CPF ou CNPJ, só números.</span></label>
        <label><span className="field-label">Nome que aparece no banco</span>
          <input className="field-input" value={form.pixName} maxLength={25} onChange={(event) => change({ pixName: event.target.value })} />
          <span className="field-hint block">Igual ao da conta: a cliente confere antes de pagar.</span></label>
        <label><span className="field-label">Taxa de entrega em Manaus (R$)</span>
          <input className="field-input" type="number" min="0" step="0.01" value={form.deliveryFee} onChange={(event) => change({ deliveryFee: Number(event.target.value) })} /></label>
        <label><span className="field-label">WhatsApp da loja</span>
          <input className="field-input" inputMode="numeric" placeholder="92999999999" value={form.whatsapp} onChange={(event) => change({ whatsapp: event.target.value.replace(/\D/g, "").slice(0, 11) })} />
          <span className="field-hint block">A cliente manda o comprovante por aqui.</span></label>
        <label><span className="field-label">Tempo para pagar o Pix (minutos)</span>
          <input className="field-input" type="number" min="15" max="1440" value={form.pixMinutes} onChange={(event) => change({ pixMinutes: Number(event.target.value) })} />
          <span className="field-hint block">Depois disso as peças voltam para a venda.</span></label>
      </div>
      {error && <ErrorMessage message={error} />}
      {message && <p role="status" className="rounded-xl bg-brand-50 p-4 text-sm text-brand-800">{message}</p>}
      <button className="btn-primary" disabled={busy}>{busy ? "Salvando…" : "Salvar"}</button>
    </form>
  );
}
