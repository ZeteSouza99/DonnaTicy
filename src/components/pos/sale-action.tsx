"use client";
import { useRef, useState } from "react";
import { clientFetch } from "@/lib/client-fetch";
import { useApiQuery } from "@/hooks/use-api-query";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { formatBRL } from "@/lib/format";
import { toCents, fromCents } from "@/lib/money";
import { paymentDiscountCents, type DiscountUnit } from "@/lib/payment-discount";

const methods: Record<string,string> = { DEBIT:"Débito", CREDIT:"Crédito", CASH:"Dinheiro", PIX:"Pix" };
type Payment = { id:string; method:string; gateway:string; status:string; grossAmount:number; installments:number };
export function SaleAction({order,action,onClose,onSaved}:{order:{id:string;code:string};action:"cancel"|"payment";onClose:()=>void;onSaved:()=>void}) {
  const {data,error} = useApiQuery<{payments:Payment[]; total:number; discountTotal:number; shippingCost:number; closedPaymentIds:string[]}>(action==="payment" ? `/api/orders/${order.id}?paymentReview=1` : null,"no-store");
  const [reason,setReason]=useState(""), [confirmed,setConfirmed]=useState(false);
  const [selected,setSelected]=useState(""), [method,setMethod]=useState(""), [parts,setParts]=useState<number|null>(null);
  const [unit,setUnit]=useState<DiscountUnit>("PERCENT"), [value,setValue]=useState("");
  const attempt=useRef({payload:"",key:""});
  const [busy,setBusy]=useState(false), [failure,setFailure]=useState("");
  const payments=data?.payments.filter(p=>p.method in methods && p.gateway==="INTERNAL" && ["PENDING","CONFIRMED"].includes(p.status)) ?? [];
  const payment=payments.find(p=>p.id===selected) ?? payments[0];
  const newMethod = method || payment?.method || "";
  const installments = newMethod === "CREDIT" ? (parts ?? payment?.installments ?? 1) : 1;
  const base = toCents(Number(payment?.grossAmount ?? 0));
  const rate = Number(value);
  const reduction = Number.isFinite(rate) && rate > 0 && rate <= 99999999 ? paymentDiscountCents(base,unit,rate) : 0;
  const total = toCents(Number(data?.total ?? 0));
  const hasDiscount = value !== "" && rate !== 0;
  const validDiscount = reduction > 0 && reduction <= base && reduction <= total-toCents(Number(data?.shippingCost ?? 0)) && (unit !== "PERCENT" || rate <= 100);
  const closed = !!payment && data?.closedPaymentIds.includes(payment.id);
  const canAdjust = !!payment && !closed && (hasDiscount ? validDiscount && !!reason.trim() : newMethod !== payment.method || installments !== payment.installments);
  const cancel=action==="cancel";
  useDialogFocus("sale-action",()=>{if(!busy)onClose()});
  async function submit(e:React.FormEvent) {
    e.preventDefault(); if(busy || (!cancel && (!payment || !canAdjust)))return;
    setBusy(true);setFailure("");
    try {
      const body=cancel ? {status:"CANCELLED",cancelReason:reason.trim()} : {action:"changePayment",paymentId:payment.id,previousMethod:payment.method,previousInstallments:payment.installments,method:newMethod,installments,
        ...(hasDiscount && { discount:{unit,value:rate,previousAmount:fromCents(base),previousTotal:fromCents(total),reason:reason.trim()} })};
      const payload=JSON.stringify(body);
      if (attempt.current.payload!==payload) attempt.current={payload,key:crypto.randomUUID()};
      await clientFetch(`/api/orders/${order.id}`,{method:"PATCH",headers:cancel?undefined:{"Idempotency-Key":attempt.current.key},body});onSaved();
    } catch(e){setFailure(e instanceof Error?e.message:"Falha ao salvar.");} finally{setBusy(false);}
  }
  return <div className="dialog-backdrop"><form id="sale-action" role="dialog" aria-modal="true" aria-label={cancel?"Cancelar venda":"Ajustar pagamento"} tabIndex={-1} onSubmit={submit} className="panel max-h-[90dvh] w-full max-w-md space-y-4 overflow-y-auto p-6">
    <h2 className="text-lg font-semibold">{cancel?"Cancelar venda":"Ajustar pagamento"} · {order.code}</h2>
    {cancel ? <><label className="block">Motivo do cancelamento<textarea required maxLength={500} className="field-input" value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Confirmo o cancelamento. As peças estão na loja ou já foram devolvidas.</label><p>Valores recebidos geram reembolso pendente no financeiro.</p></> :
    <><label className="block">Recebimento<select aria-label="Recebimento" className="field-input" value={payment?.id ?? ""} onChange={e=>{setSelected(e.target.value);setMethod("");setParts(null);setValue("");setReason("")}}>{payments.map(p=><option key={p.id} value={p.id}>{methods[p.method]} · {formatBRL(Number(p.grossAmount))} · {p.installments}x</option>)}</select></label>
    <label className="block">Forma de pagamento<select aria-label="Forma de pagamento" required className="field-input" value={newMethod} onChange={e=>{setMethod(e.target.value);setParts(1)}}>{Object.entries(methods).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    {newMethod==="CREDIT" && <label>Parcelas<input className="field-input" type="number" min="1" max="12" required value={installments} onChange={e=>setParts(Number(e.target.value))}/></label>}
    {payment && <><div className="grid grid-cols-[1fr_5rem] items-end gap-2">
      <label>Desconto neste recebimento<input type="number" step=".01" min="0" max={unit==="PERCENT"?100:fromCents(base)} className="field-input" placeholder="0" value={value} onChange={e=>setValue(e.target.value)}/></label>
      <select aria-label="Unidade do desconto" className="field-input" value={unit} onChange={e=>setUnit(e.target.value as DiscountUnit)}><option value="PERCENT">%</option><option value="BRL">R$</option></select></div>
      {hasDiscount && <><label className="block">Motivo do ajuste<input required maxLength={500} className="field-input" value={reason} onChange={e=>setReason(e.target.value)}/></label>
      {validDiscount && <div className="space-y-1" aria-live="polite">
        <p>{methods[newMethod]}: {formatBRL(fromCents(base))} → <strong>{formatBRL(fromCents(base-reduction))}</strong></p>
        <p>Desconto adicional: {formatBRL(fromCents(reduction))}</p>
        {payments.filter(p => p.id !== payment.id).map(p =>
          <p key={p.id}>{methods[p.method]}{p.method === "CREDIT" ? ` em ${p.installments}x` : ""}: {formatBRL(Number(p.grossAmount))}</p>)}
        <p>Desconto total: {formatBRL(Number(data?.discountTotal))} → {formatBRL(fromCents(toCents(Number(data?.discountTotal))+reduction))}</p>
        <p>Total da venda: {formatBRL(fromCents(total))} → <strong>{formatBRL(fromCents(total-reduction))}</strong></p>
      </div>}</>}
      {closed && <p role="alert">O caixa do dia desse recebimento está fechado. Confira o fechamento antes de ajustar.</p>}
    </>}</>}
    {(failure||error)&&<p role="alert">{failure||error}</p>}
    <button type="button" disabled={busy} onClick={onClose} className="btn-secondary">Voltar</button>{" "}
    <button disabled={busy || (cancel ? !confirmed || !reason.trim() : !canAdjust)} className="btn-primary">{cancel?"Confirmar cancelamento":"Confirmar ajuste"}</button>
  </form></div>;
}
