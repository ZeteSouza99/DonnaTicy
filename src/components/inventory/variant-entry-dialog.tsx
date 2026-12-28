"use client";

import { useEffect, useRef, useState } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { ApiError, clientFetch } from "@/lib/client-fetch";
import { ErrorMessage } from "@/components/ui/feedback";

type Option = {id:string; name:string};
type Form = {colorId:string; colorName:string; hex:string; sizeId:string; sizeName:string; quantity:string; notes:string};
type Attempt = {key:string; form:Form};
type Result = {sku:string; created:boolean; balance:number; received:number};
type Variant = {sku:string; isActive:boolean; stockPositions:{locationId:string; quantity:number}[]};
const empty:Form={colorId:"",colorName:"",hex:"#808080",sizeId:"",sizeName:"",quantity:"1",notes:""};
const NEW="__new__";

export function VariantEntryDialog({product,location,userId,onClose,onReceived}:{
  product:Option; location:Option; userId:string; onClose:()=>void; onReceived:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const sending=useRef(false);
  const storageKey=["donnaticy.variant-entry",userId,product.id,location.id].join(".");
  const [pending,setPending]=useState<Attempt|null>(()=>{
    try{return JSON.parse(sessionStorage.getItem(storageKey)??"null");}catch{return null;}
  });
  const [form,setForm]=useState<Form>(pending?.form??empty);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [result,setResult]=useState<Result|null>(null);
  const colors=useApiQuery<{data:Option[]}>("/api/catalog/colors?limit=500","no-store");
  const sizes=useApiQuery<{data:Option[]}>("/api/catalog/sizes?limit=500","no-store");
  const chosen=Boolean(form.colorId && form.sizeId);
  const registered=chosen && form.colorId!==NEW && form.sizeId!==NEW;
  const query=new URLSearchParams({productId:product.id,colorId:form.colorId,sizeId:form.sizeId,limit:"1"});
  const match=useApiQuery<{data:Variant[]}>(registered ? "/api/catalog/variants?"+query : null,"no-store");
  const existing=registered && !match.loading && !match.error ? match.data?.data[0] : undefined;
  const colorName=form.colorId===NEW ? form.colorName.trim() : colors.data?.data.find(c=>c.id===form.colorId)?.name;
  const sizeName=form.sizeId===NEW ? form.sizeName.trim() : sizes.data?.data.find(s=>s.id===form.sizeId)?.name;
  const update=(change:Partial<Form>)=>{setForm(f=>({...f,...change}));setError("");};
  useEffect(()=>{const el=dialog.current;el?.showModal();return ()=>el?.close();},[]);

  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(sending.current || result)return;
    setError("");sending.current=true;setBusy(true);
    try{
      const attempt=pending??{key:crypto.randomUUID(),form};
      sessionStorage.setItem(storageKey,JSON.stringify(attempt));
      setPending(attempt);
      const f=attempt.form;
      const response=await clientFetch<Result>("/api/inventory/variant-entries",{method:"POST",headers:{"Idempotency-Key":attempt.key},
        body:{productId:product.id,locationId:location.id,quantity:Number(f.quantity),notes:f.notes,
          color:f.colorId===NEW?{name:f.colorName,hexValue:f.hex}:{id:f.colorId},
          size:f.sizeId===NEW?{name:f.sizeName}:{id:f.sizeId}}});
      setResult(response);setPending(null);sessionStorage.removeItem(storageKey);onReceived();
    }catch(e){
      if(e instanceof ApiError && [400,401,403,404,409,422].includes(e.status)){
        setPending(null);sessionStorage.removeItem(storageKey);
      }
      setError(e instanceof Error?e.message:"Falha ao registrar a entrada.");
    }finally{sending.current=false;setBusy(false);}
  }
  const optionsError=colors.error || sizes.error;
  const blocked=optionsError || !colorName || !sizeName || (registered && (match.loading || match.error || existing?.isActive===false));
  return <dialog ref={dialog} aria-labelledby="entry-title" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}
    className="m-auto w-full max-w-lg rounded-xl border bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/40">
    <h2 id="entry-title" className="text-xl font-semibold">Entrada por cor e tamanho</h2>
    <p className="mb-4 text-sm">{product.name} · {location.name}</p>
    {result ? <div className="space-y-3" role="status">
      <p>{result.created?"Variação criada.":"Entrada na variação existente."} {colorName} · {sizeName}</p>
      <p>SKU {result.sku} · Saldo físico após a entrada: {result.balance}</p>
      <button onClick={onClose} className="btn-primary">Concluir</button>
    </div> : <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy || !!pending} className="grid gap-3 sm:grid-cols-2">
        <label>Cor<select aria-label="Cor" className="field-input" required value={form.colorId} onChange={e=>update({colorId:e.target.value})}>
          <option value="">Selecione</option>{colors.data?.data.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}<option value={NEW}>Nova cor…</option>
        </select></label>
        <label>Tamanho<select aria-label="Tamanho" className="field-input" required value={form.sizeId} onChange={e=>update({sizeId:e.target.value})}>
          <option value="">Selecione</option>{sizes.data?.data.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}<option value={NEW}>Novo tamanho…</option>
        </select></label>
        {form.colorId===NEW&&<><label>Nome da nova cor<input className="field-input" required maxLength={60} value={form.colorName} onChange={e=>update({colorName:e.target.value})}/></label>
          <label>Amostra da cor<input className="field-input" type="color" value={form.hex} onChange={e=>update({hex:e.target.value})}/></label></>}
        {form.sizeId===NEW&&<label>Novo tamanho<input className="field-input" required maxLength={10} value={form.sizeName} onChange={e=>update({sizeName:e.target.value})}/></label>}
        <label>Quantidade encontrada<input className="field-input" type="number" min="1" max="2147483647" step="1" required value={form.quantity} onChange={e=>update({quantity:e.target.value})}/></label>
        <label className="sm:col-span-2">Observação<input className="field-input" maxLength={500} value={form.notes} onChange={e=>update({notes:e.target.value})}/></label>
      </fieldset>
      {optionsError&&<ErrorMessage message={optionsError} onRetry={()=>{colors.refresh();sizes.refresh();}}/>}
      {registered&&match.error&&<ErrorMessage message={match.error} onRetry={match.refresh}/>}
      {chosen && colorName && sizeName && !match.loading && !match.error && <p className="text-sm" aria-live="polite">
        {existing ? existing.isActive ? `SKU ${existing.sku} · Saldo físico atual: ${existing.stockPositions.find(p=>p.locationId===location.id)?.quantity??0}` : "Esta variação está inativa."
          : "A loja usará a combinação informada e criará o código interno se ela for nova."}
      </p>}
      {pending&&!busy&&<p role="status">Há uma tentativa pendente. Reenvie para conferir o resultado sem duplicar a entrada.</p>}
      {error&&<ErrorMessage message={error}/>}
      <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Fechar</button>
        <button className="btn-primary" disabled={busy || (!pending && !!blocked)}>{busy?"Registrando…":pending?"Reenviar entrada":"Registrar entrada"}</button></div>
    </form>}
  </dialog>;
}
