"use client";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { clientFetch, ApiError } from "@/lib/client-fetch";
type Pending = { key: string; input: unknown };
function parsePending(value: string | null): Pending | null {
  try {
    const pending: Pending | null = JSON.parse(value ?? "null");
    return pending?.key && pending.input ? pending : null;
  } catch { return null; }
}

const endpoints = {
  orders: { path: "/api/orders", method: "POST" },
  exchanges: { path: "/api/sales/exchanges", method: "POST" },
  online: { path: "/api/loja/pedidos", method: "POST" },
  cashMovement: { path: "/api/financial/closing", method: "PATCH" },
} as const;

export function useCheckoutOperation(userId: string, scope: keyof typeof endpoints = "orders") {
 const storageKey = `donnaticy.checkout.${scope}.${userId}`;
 const subscribe = useCallback((notify: () => void) => {
   window.addEventListener(storageKey, notify);
   window.addEventListener("storage", notify);
   return () => {
     window.removeEventListener(storageKey, notify);
     window.removeEventListener("storage", notify);
   };
 }, [storageKey]);
 const read = useCallback(() => {
   try { return sessionStorage.getItem(storageKey); } catch { return null; }
 }, [storageKey]);
 const raw = useSyncExternalStore(subscribe, read, () => null);
 const pending = useMemo(() => parsePending(raw), [raw]);
 const busy = useRef(false);
 async function submit<T>(input?: unknown): Promise<T> {
  if(busy.current) throw new Error("A operação já está sendo enviada. Aguarde.");
  busy.current = true;
  try {
   let operation = parsePending(read());
   if(!operation) {
    if(!input) throw new Error("Nenhuma operação pendente.");
    operation = {key:crypto.randomUUID(),input};
    try { sessionStorage.setItem(storageKey,JSON.stringify(operation)); } catch { throw new Error("Não foi possível salvar a tentativa neste navegador. Libere o armazenamento para continuar."); }
    window.dispatchEvent(new Event(storageKey));
   }
   const endpoint = endpoints[scope];
   const result = await clientFetch<T>(endpoint.path, {method:endpoint.method,headers:{"Idempotency-Key":operation.key},body:operation.input});
   try { sessionStorage.removeItem(storageKey); } catch {} window.dispatchEvent(new Event(storageKey));
   return result;
  } catch(error) {
   // Validação negativa é definitiva. Falha de rede/servidor preserva o mesmo identificador.
   if(error instanceof ApiError && [400,404,409,422].includes(error.status)) {
    try { sessionStorage.removeItem(storageKey); } catch {} window.dispatchEvent(new Event(storageKey));
   }
   throw error;
  } finally {busy.current = false;}
 }
 return {pending,submit};
}
