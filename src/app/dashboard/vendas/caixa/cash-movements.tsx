"use client";
import { useState } from "react";
import { useSessionUser } from "@/components/layout/session-context";
import { useCheckoutOperation } from "@/hooks/use-checkout-operation";
import { formatBRL } from "@/lib/format";

type Kind = "SUPPLY" | "WITHDRAWAL";
const labels = { SUPPLY: "Suprimento", WITHDRAWAL: "Sangria" };
export function CashMovements({ day, openingId, revision, editable, movements, refresh }: {
  day: string; openingId: string; revision: number; editable: boolean; refresh: () => void;
  movements: { id: string; kind: string; amount: string; reason: string }[];
}) {
  const [kind, setKind] = useState<Kind | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const user = useSessionUser();
  const operation = useCheckoutOperation(`${user.id}.${openingId}`, "cashMovement");
  async function submit(input?: { day: string; openingId: string; revision: number; kind: Kind; amount: number; reason: string }) {
    setBusy(true); setError("");
    try {
      await operation.submit(input);
      setAmount(""); setReason(""); setKind(null);
      refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Falha ao registrar o movimento."); }
    finally { setBusy(false); }
  }
  return <section id="movimentos" className="panel grid gap-4">
    <h2 className="panel-title">Movimentos em dinheiro</h2>
    {operation.pending && <div className="grid gap-3">
      <p>Aguardando confirmação do movimento. Retome o envio para conferir o registro.</p>
      <button type="button" className="btn-secondary justify-self-start" disabled={busy} onClick={() => submit()}>Retomar movimento</button>
    </div>}
    {editable && !operation.pending && <div className="flex flex-wrap gap-2">{(["WITHDRAWAL", "SUPPLY"] as const).map(k =>
      <button type="button" key={k} disabled={busy} aria-pressed={kind === k} className="btn-secondary"
        onClick={() => { setKind(k); setError(""); }}>{labels[k]}</button>)}</div>}
    {editable && !operation.pending && kind && <form className="grid gap-3" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      await submit({ day, openingId, revision, kind, amount: Number(amount), reason: reason.trim() });
    }}>
      <label>Valor do movimento<input className="field-input" required type="number" min=".01" step=".01" disabled={busy}
        value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label>Motivo do movimento<input className="field-input" required maxLength={500} disabled={busy}
        value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button className="btn-primary justify-self-start" disabled={busy || !reason.trim()}>Confirmar {labels[kind].toLowerCase()}</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {movements.length > 0 && <ul>{movements.map(m => <li key={m.id}>{labels[m.kind as Kind]} · {formatBRL(Number(m.amount))} · {m.reason}</li>)}</ul>}
  </section>;
}
