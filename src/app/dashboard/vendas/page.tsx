"use client";
import { useApiQuery } from "@/hooks/use-api-query";
import { useRemoteLoad } from "@/hooks/use-remote-load";

import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { useCounterDesk, type DeliveryAddress } from "@/hooks/use-counter-desk";
import type { CartItem } from "@/hooks/use-stored-cart";
import { useCheckoutOperation } from "@/hooks/use-checkout-operation";
import { useSessionUser } from "@/components/layout/session-context";
import { CustomerPicker } from "@/components/pos/customer-picker";
import { CartPanel } from "@/components/pos/cart-panel";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { can } from "@/lib/permissions";
import { totalAvailable } from "@/lib/stock";
import {
  Search,
  Plus,
  X,
  Check,
  Loader2,
  CreditCard,
  Banknote,
  QrCode,
  User as UserIcon,
  ClipboardList,
  Receipt,
  RefreshCcw,
  Ticket,
} from "lucide-react";
import { ApiError, clientFetch } from "@/lib/client-fetch";
import { RECEIPT_PRINTING } from "@/lib/features";
import { printSaleReceipt, type SaleReceiptData } from "@/lib/print";
import { useDebounce } from "@/hooks/use-debounce";
import { LoadingSpinner } from "@/components/ui/feedback";
import { MoneyInput } from "@/components/ui/money-input";

// ----------------------------------------------------------------------------
// Tipos
// ----------------------------------------------------------------------------

interface Customer {
  id: string;
  fullName: string;
  phone?: string | null;
}

interface StoreLocation {
  id: string;
  name: string;
  type: string;
}

interface StoreCreditInfo {
  id: string;
  code: string;
  remainingAmount: number;
  customerId: string;
}

interface VariantStock {
  locationId: string;
  quantity: number;
  reservedQty: number;
}

interface Variant {
  lots?:{code:string;expiresOn:string}[];
  id: string;
  sku: string;
  barcode?: string | null;
  additionalCost: number | string;
  product: {
    id: string;
    code: string;
    name: string;
    basePrice: number | string;
  };
  color: { id: string; name: string; hexValue?: string | null };
  size: { id: string; name: string };
  stockPositions: VariantStock[];
}

type PaymentMethod = "CREDIT" | "DEBIT" | "PIX" | "CASH";

interface Payment {
  uid: number;
  method: PaymentMethod;
  amount: string;
  installments: number;
}

interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  totalPages: number;
}

// ----------------------------------------------------------------------------
// Constantes
// ----------------------------------------------------------------------------

const PAY_METHODS: { value: PaymentMethod; label: string; icon: typeof CreditCard }[] = [
  { value: "CREDIT", label: "Crédito", icon: CreditCard },
  { value: "DEBIT", label: "Débito", icon: CreditCard },
  { value: "CASH", label: "Dinheiro", icon: Banknote },
  { value: "PIX", label: "PIX", icon: QrCode },
];

let payUidCounter = 1;

// ----------------------------------------------------------------------------
// Utils
// ----------------------------------------------------------------------------

function formatBRL(v: number): string {
  return Number(v ?? 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function num(v: number | string | null | undefined): number {
  return Number(v ?? 0);
}

// ============================================================================
// Componente principal — PDV
// ============================================================================

export default function PdvPage(): React.ReactNode {
  const router = useRouter();
  const sessionUser = useSessionUser();
  const canReadCash = can(sessionUser.role, "financial", "read");
  const cash = useApiQuery<{ openingId: string | null; revision: number; status: "unopened" | "open" | "closed" }>(
    canReadCash ? "/api/financial/closing?status=1" : null, "no-store",
  );
  const refreshCash = cash.refresh;
  useEffect(() => {
    window.addEventListener("focus", refreshCash);
    return () => window.removeEventListener("focus", refreshCash);
  }, [refreshCash]);
  const [receiptRetry, setReceiptRetry] = useState<SaleReceiptData | null>(null);
  const [printing, setPrinting] = useState(false);
  const checkout = useCheckoutOperation(sessionUser.id);

  // -------- Lookups --------
  const [customers, setCustomers] = useState<Customer[]>([]);
  const desk=useCounterDesk(sessionUser.id);
  const {delivery,customerId,discountAmount,discountMode,discountPercent,address,freight,recipient,items:cart}=desk.active;
  const setDelivery=(v:boolean)=>desk.field("delivery",v);
  const [locationId, setLocationId] = useState("");

  // -------- Pedido em construção --------
  const setCustomerId=(v:string)=>desk.field("customerId",v);
  const setDiscountAmount=(v:string)=>desk.field("discountAmount",v);
  const setDiscountMode=(v:"AMOUNT"|"PERCENT")=>desk.field("discountMode",v);
  const setDiscountPercent=(v:string)=>desk.field("discountPercent",v);
  const {ready:cartReady,restored}=desk;
  const setCart=(v:CartItem[]|((old:CartItem[])=>CartItem[]))=>desk.field("items",v);
  const addresses=useApiQuery<(DeliveryAddress&{id:string;label:string})[]>(delivery&&customerId?"/api/customers/"+customerId+"/addresses":null);
  const [holdingLabel,setHoldingLabel]=useState("");
  const [resuming,setResuming]=useState(false);

  // -------- Busca de produto --------
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 300);
  const searchUrl = debouncedSearch.trim().length >= 2 ? `/api/catalog/variants?search=${encodeURIComponent(debouncedSearch)}&limit=40` : null;
  const variants = useApiQuery<PaginatedResponse<Variant>>(searchUrl);
  const searchResults = searchUrl && variants.url === searchUrl && !variants.error ? variants.data?.data ?? [] : [];
  const isSearching = variants.loading;
  const [isScanning,setIsScanning]=useState(false);
  const scanEpoch=useRef(0);
  const scanQueue=useRef(Promise.resolve());const scanCount=useRef(0);
  const [scanMessage,setScanMessage]=useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  // -------- Modal de pagamento --------
  const [showPayment, setShowPayment] = useState(false);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // -------- Vale-troca --------
  const [creditCodeInput, setCreditCodeInput] = useState("");
  const appliedCredit=desk.active.credit;
  const setAppliedCredit=(v:StoreCreditInfo|null)=>desk.field("credit",v);
  const [isValidatingCredit, setIsValidatingCredit] = useState(false);

  // -------- Modal novo cliente --------
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCust, setNewCust] = useState({ name: "", phone: "" });
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);

  // -------- Totais --------
  const subtotal = useMemo(
    () => cart.reduce((s, i) => s + i.unitPrice * i.quantity, 0),
    [cart],
  );
  const manualDiscount = useMemo(() => {
    if (discountMode === "PERCENT") {
      const pct = Math.min(100, Math.max(0, Math.trunc(Number(discountPercent) || 0)));
      return Math.round(subtotal * pct) / 100;
    }
    return Math.min(Math.max(0, Number(discountAmount) || 0), subtotal);
  }, [discountMode, discountPercent, discountAmount, subtotal]);

  const discount = manualDiscount;
  const merchandise=Math.max(0,subtotal-discount);
  const total=Math.round((merchandise+(delivery?Number(freight||0):0))*100)/100;
  const creditApplied=appliedCredit?Math.min(Number(appliedCredit.remainingAmount),merchandise):0;
  const toPay=Math.round((total-creditApplied)*100)/100;
  const paidAmount = useMemo(
    () => payments.reduce((s, p) => s + (Number(p.amount) || 0), 0),
    [payments],
  );
  const missing = toPay - paidAmount;
  const change = paidAmount - toPay;
  const itemCount = cart.reduce((s, i) => s + i.quantity, 0);

  // -------- Carregar opções iniciais --------
  const loadRemote = useCallback(async (signal: AbortSignal) => {
    try {
      const locs = await clientFetch<PaginatedResponse<StoreLocation>>("/api/inventory/locations?limit=100&active=true", { signal });
      const assigned = locs.data.find(l => l.id === sessionUser.locationId);
      const store = assigned ?? locs.data.find(l => l.type === "STORE") ?? locs.data[0];
      if (store) {
        setLocationId(store.id);
      } else {
        setLocationId("");
        setError("Cadastre um local de estoque ativo para vender.");
      }
    } catch (e) {
      if (signal.aborted) return;
      setError(e instanceof Error ? e.message : "Erro ao carregar dados.");
    }
  }, [sessionUser.locationId]);

  const { loading: isLoadingOptions } = useRemoteLoad(loadRemote);

  // -------- Hotkey Ctrl+K --------
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // -------- Helpers de estoque/carrinho --------
  function getAvailable(v: Variant): number {
    return totalAvailable(v.stockPositions.filter((s) => s.locationId === locationId));
  }

  function addToCart(v: Variant, fromScan=false): void {
    if(resuming)return;
    if(!fromScan)setError(null);
    const unitPrice = num(v.product.basePrice) + num(v.additionalCost);
    const available = getAvailable(v);
    setCart((prev) => {
      const existing = prev.find((i) => i.variantId === v.id);
      if (existing) {
        if (existing.quantity + 1 > available) {
          setError(`Estoque insuficiente para ${v.sku} (disponível: ${available}).`);
          return prev;
        }
        return prev.map((i) =>
          i.variantId === v.id ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      if (available < 1) {
        setError(`Sem estoque para ${v.sku}.`);
        return prev;
      }
      return [
        ...prev,
        {
          variantId: v.id,
          sku: v.sku,
          productName: v.product.name,
          colorName: v.color.name,
          colorHex: v.color.hexValue,
          sizeName: v.size.name,
          unitPrice,
          quantity: 1,
          available,
        },
      ];
    });
    if(!fromScan){setSearch("");searchInputRef.current?.focus();}
  }

  /**
   * Leitura de código de barras: o leitor digita o código e envia Enter.
   * Faz lookup EXATO por código de barras (ou SKU) e lança a peça no carrinho.
   */
  function handleScan(){
    const code=search.trim();if(!code)return;
    const epoch=scanEpoch.current;setSearch("");scanCount.current++;setIsScanning(true);
    scanQueue.current=scanQueue.current.then(async()=>{
      try{const v=await clientFetch<Variant>("/api/catalog/variants/lookup?code="+encodeURIComponent(code));if(scanEpoch.current===epoch){addToCart(v,true);setScanMessage("Lido: "+v.product.name+(v.lots?.length?" · retirar primeiro do lote "+v.lots[0].code+" (validade "+v.lots[0].expiresOn.slice(0,10)+")":""));}}
      catch(e){setError(e instanceof ApiError && e.status===404?"Código desconhecido: "+code:"Falha ao consultar "+code+". Confira a conexão e leia novamente.");}
      finally{scanCount.current--;if(!scanCount.current)setIsScanning(false);}
    });
  }
  async function resumeTicket(id:string){
    const t=desk.held.find(x=>x.id===id);if(!t||cart.length)return;setResuming(true);
    try{const items=await Promise.all(t.desk.items.map(async i=>{const v=await clientFetch<Variant>("/api/catalog/variants/"+i.variantId);return {...i,available:getAvailable(v),unitPrice:num(v.product.basePrice)+num(v.additionalCost)};}));
      const credit=t.desk.credit?await clientFetch<PaginatedResponse<StoreCreditInfo>>("/api/sales/store-credits?"+new URLSearchParams({code:t.desk.credit.code,customerId:t.desk.customerId})):null;
      desk.resume(id,items,credit?.data[0]??null);setError(items.some(i=>i.quantity>i.available)?"Revise as quantidades: o saldo mudou.":null);setSuccess("Atendimento retomado com preços e saldos atualizados.");}
    catch(e){setError(e instanceof Error?e.message:"Não foi possível retomar.");}finally{setResuming(false);}
  }
  function changeQty(variantId: string, delta: number): void {
    setError(null);
    setCart((prev) =>
      prev.map((i) => {
        if (i.variantId !== variantId) return i;
        const next = i.quantity + delta;
        if (next < 1) return i;
        if (next > i.available) {
          setError(`Estoque insuficiente (disponível: ${i.available}).`);
          return i;
        }
        return { ...i, quantity: next };
      }),
    );
  }

  function setQty(variantId: string, q: number): void {
    setCart((prev) =>
      prev.map((i) =>
        i.variantId === variantId
          ? { ...i, quantity: Math.max(1, Math.min(i.available, q || 1)) }
          : i,
      ),
    );
  }

  function removeFromCart(variantId: string): void {
    setCart((prev) => prev.filter((i) => i.variantId !== variantId));
  }

  function clearCart(): void {
    scanEpoch.current++;desk.clear();
    setCart([]);
    setDiscountAmount("0");
    setDiscountPercent("0");
    setPayments([]);
    setAppliedCredit(null);
    setCreditCodeInput("");
    setError(null);
  }

  // -------- Vale-troca --------
  async function validateStoreCredit(): Promise<void> {
    const code = creditCodeInput.trim().toUpperCase();
    if (!code) return;
    if (!customerId) {
      setError("Selecione o cliente dono do vale-troca antes de aplicar.");
      return;
    }
    setIsValidatingCredit(true);
    setError(null);
    try {
      const res = await clientFetch<PaginatedResponse<StoreCreditInfo>>(
        `/api/sales/store-credits?code=${encodeURIComponent(code)}&customerId=${encodeURIComponent(customerId)}`,
      );
      const credit = res.data[0];
      if (!credit) {
        setError("Vale-troca não encontrado, já utilizado ou não pertence ao cliente.");
        return;
      }
      setAppliedCredit(credit);
      setCreditCodeInput("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao validar vale-troca.");
    } finally {
      setIsValidatingCredit(false);
    }
  }

  // -------- Cliente inline --------
  async function handleCreateCustomer(): Promise<void> {
    const name = newCust.name.trim();
    const phoneDigits = newCust.phone.replace(/\D/g, "");
    if (!name || !phoneDigits) return;
    setIsCreatingCustomer(true);
    setError(null);
    try {
      const created = await clientFetch<Customer>("/api/customers", {
        method: "POST",
        body: { fullName: name, phone: phoneDigits },
      });
      setCustomers((prev) => [...prev, created]);
      setCustomerId(created.id);
      setShowNewCustomer(false);
      setNewCust({ name: "", phone: "" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao cadastrar cliente.");
    } finally {
      setIsCreatingCustomer(false);
    }
  }

  // -------- Pagamento --------
  function openPayment(method?:PaymentMethod): void {
    if(scanCount.current || resuming)return;
    if (cart.length === 0) {
      setError("Adicione itens ao carrinho antes de finalizar.");
      return;
    }
    setError(null);
    setPayments(method&&toPay>0?[{uid:payUidCounter++,method,amount:toPay.toFixed(2),installments:1}]:[]);
    setShowPayment(true);
  }

  function addPayment(method: PaymentMethod): void {
    const remaining = Math.max(0, toPay - paidAmount);
    setPayments((prev) => [
      ...prev,
      {
        uid: payUidCounter++,
        method,
        amount: remaining > 0 ? remaining.toFixed(2) : "0",
        installments: 1,
      },
    ]);
  }

  function updatePayment(uid: number, patch: Partial<Payment>): void {
    setPayments((prev) => prev.map((p) => (p.uid === uid ? { ...p, ...patch } : p)));
  }

  function removePayment(uid: number): void {
    setPayments((prev) => prev.filter((p) => p.uid !== uid));
  }

  async function finalize(): Promise<void> {
    if(delivery && (!recipient.trim() || !address.street.trim() || !address.number.trim() || !address.city.trim())){setError("Confira o destinatário e o endereço de entrega.");return;}
    if (payments.length === 0 && toPay > 0.01) {
      setError("Adicione pelo menos uma forma de pagamento.");
      return;
    }
    if (missing > 0.01) {
      setError(`Faltam ${formatBRL(missing)} para fechar a venda.`);
      return;
    }
    setIsSubmitting(true);
    setError(null);

    // Ajusta sobra (troco) no último pagamento em CASH, se houver
    const adjusted = payments
      .map((p) => ({
        method: p.method,
        amount: Number(p.amount),
        installments: p.method === "CREDIT" ? p.installments : 1,
      }))
      .filter((p) => p.amount > 0);
    const sum = adjusted.reduce((s, p) => s + p.amount, 0);
    const overpay = sum - toPay;
    if (overpay > 0.01) {
      const idxFromEnd = [...adjusted].reverse().findIndex((p) => p.method === "CASH");
      if (idxFromEnd >= 0) {
        const idx = adjusted.length - 1 - idxFromEnd;
        adjusted[idx] = { ...adjusted[idx], amount: adjusted[idx].amount - overpay };
      }
    }

    try {
      const created = await checkout.submit<{
        code: string;
        createdAt: string;
        subtotal: number;
        discountTotal: number;
        total: number;
        customer?: { fullName: string } | null;
        seller?: { name: string } | null;
        couponCode?: string;
        couponDiscount?: number;
        usedStoreCreditAmount?: number | string | null;
        usedStoreCredit?: { code: string } | null;
        items: { quantity: number; unitPrice: number | string; variant: {
          product: { name: string }; color: { name: string }; size: { name: string };
        } }[];
      }>({
          channel: delivery ? "ECOMMERCE" : "STORE",
          cashOpeningId: cash.data?.openingId ?? undefined,
          cashRevision: cash.data?.revision,
          payOnDelivery: delivery,
          deliveryMethod: delivery ? "STANDARD" : undefined,
          shippingAddress:delivery?address:undefined,recipient:delivery?recipient:undefined,shippingCost:delivery?Number(freight||0):0,
          customerId: customerId || undefined,
          locationId: locationId || undefined,
          storeCreditCode: appliedCredit?.code,
          discount: discount > 0 ? Math.round(discount * 100) / 100 : undefined,
          items: cart.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
          payments: adjusted,
      });
      if (RECEIPT_PRINTING) {
        const methodLabel = (m: PaymentMethod): string =>
          PAY_METHODS.find((pm) => pm.value === m)?.label ?? m;
        const paidSum = payments.reduce((s, p) => s + Number(p.amount), 0);
        const receipt: SaleReceiptData = {
          code: created.code,
          createdAt: created.createdAt ?? new Date().toISOString(),
          customerName: created.customer?.fullName,
          sellerName: created.seller?.name ?? sessionUser.name,
          items: created.items.map((i) => ({
            name: i.variant.product.name,
            color: i.variant.color.name,
            size: i.variant.size.name,
            quantity: i.quantity,
            unitPrice: num(i.unitPrice),
            totalPrice: Math.round(num(i.unitPrice) * 100) * i.quantity / 100,
          })),
          subtotal: num(created.subtotal),shippingCost:delivery?Number(freight||0):0,
          discountTotal: num(created.discountTotal),
          couponCode: created.couponCode,
          couponDiscount: created.couponDiscount,
          storeCreditCode: created.usedStoreCredit?.code,
          usedStoreCreditAmount: num(created.usedStoreCreditAmount),
          total: num(created.total),
          payments: payments.filter((p) => Number(p.amount) > 0).map((p) => ({
            label: (delivery ? "Previsto na entrega · " : "") + methodLabel(p.method),
            amount: Number(p.amount),
            installments: p.installments,
          })),
          change: Math.max(0, Math.round((paidSum - num(created.total)) * 100) / 100),
        };
        void printSaleReceipt(receipt).catch(() => setReceiptRetry(receipt));
      }
      setSuccess(delivery ? "Pedido registrado para pagamento na entrega." : "Venda concluída com sucesso!");
      setDelivery(false);
      clearCart();
      setCustomerId("");
      setShowPayment(false);
      setTimeout(() => setSuccess(null), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao finalizar venda.");
      cash.refresh();
    } finally {
      setIsSubmitting(false);
    }
  }

  // ----------------------------------------------------------------------------
  // Render
  // ----------------------------------------------------------------------------

  useDialogFocus(checkout.pending ? null : showNewCustomer ? "pos-new-customer" : showPayment ? "pos-payment" : null, () => { if(showNewCustomer) setShowNewCustomer(false); else setShowPayment(false); });
  if (isLoadingOptions || !cartReady) return <LoadingSpinner />;
  if(checkout.pending) return <div className="panel mx-auto max-w-lg space-y-5"><h1>Confirmando sua venda</h1><p className="text-sm text-gray-600">Aguarde a confirmação. Se a conexão cair, retome por aqui para evitar uma venda duplicada.</p>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<button className="btn-primary w-full" disabled={isSubmitting} onClick={async()=>{setIsSubmitting(true);setError(null);try { const result = await checkout.submit<{code:string}>(); clearCart();setShowPayment(false);setSuccess(`Venda ${result.code} confirmada.`); } catch(e) {setError(e instanceof Error ? e.message : "Não foi possível verificar.");} finally {setIsSubmitting(false);}}}>{isSubmitting ? "Aguarde…" : "Verificar e concluir venda"}</button></div>;


  if (!cash.data || cash.data.status !== "open") {
    if (cash.loading) return <LoadingSpinner />;
    const closed = cash.data?.status === "closed";
    return <section className="panel mx-auto grid max-w-md gap-4">
      <h1 className="panel-title">{closed ? "Caixa fechado" : "Caixa de vendas"}</h1>
      <p>{cash.error || (closed ? "Para continuar vendendo hoje, reabra o caixa do dia." : "Abra o caixa com o valor do troco para registrar vendas.")}</p>
      <Link href="/dashboard/vendas/caixa" className="btn-primary">{closed ? "Consultar caixa fechado" : "Abrir caixa"}</Link>
      <Link href="/dashboard/vendas/historico?aba=vendas" className="btn-secondary">Histórico de vendas</Link>
    </section>;
  }
  const hasSearch = search.trim().length >= 2;
  const showResults = hasSearch;
  const showCart = !hasSearch && cart.length > 0;
  const showEmpty = !hasSearch && cart.length === 0;

  return (
    <div className="pdv-layout flex min-h-[70dvh] flex-col gap-5 lg:flex-row">
      {/* ============== COLUNA PRINCIPAL ============== */}
      <div className="flex min-w-0 flex-1 flex-col pb-60 lg:pb-0">
        {/* Header */}
        <div className="mb-3 flex flex-wrap items-center gap-2 sm:gap-3">
          <h1 className="w-full text-lg sm:w-auto sm:flex-1 font-bold text-gray-900 sm:text-xl">Nova venda</h1>
          {canReadCash && <Link className="btn-secondary" href="/dashboard/vendas/caixa">
            <Banknote size={16} />
            Fechar caixa
          </Link>}
          <Link className="btn-secondary" href="/dashboard/vendas/caixa#movimentos">Sangria e suprimento</Link>
          <button type="button" className="btn-secondary" onClick={() => router.push("/dashboard/vendas/historico?acao=cancelar")}>Cancelar venda</button>
          <button
            type="button"
            onClick={() => router.push("/dashboard/vendas/troca")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-300 bg-brand-50 px-2.5 py-2 text-xs font-medium text-brand-700 hover:bg-brand-100 sm:px-3"
          >
            <RefreshCcw size={14} />
            Troca
          </button>
          <button
            type="button"
            onClick={() => router.push("/dashboard/vendas/historico?aba=pedidos")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 sm:px-3"
          >
            <ClipboardList size={14} />
            <span className="hidden sm:inline">Histórico de </span>Pedidos
          </button>
          <button
            type="button"
            onClick={() => router.push("/dashboard/vendas/historico?aba=vendas")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 sm:px-3"
          >
            <Receipt size={14} />
            <span className="hidden sm:inline">Histórico de </span>Vendas
          </button>
        </div>

        <section className="mb-3 space-y-2" aria-label="Atendimentos">
          <div className="flex flex-wrap gap-2">{cart.length>0&&<><input className="field-input !w-auto" aria-label="Nome para guardar atendimento" value={holdingLabel} placeholder="Nome do atendimento" onChange={e=>setHoldingLabel(e.target.value)}/><button className="btn-secondary" disabled={isScanning||resuming} onClick={()=>{try{desk.hold(holdingLabel.trim()||"Balcão "+new Date().toLocaleTimeString("pt-BR"));}catch{setError("Armazenamento indisponível. O atendimento continua aberto.");return;}setHoldingLabel("");setAppliedCredit(null);setCreditCodeInput("");setPayments([]);}}>Guardar atendimento</button></>}{desk.held.map(t=><button key={t.id} className="btn-secondary" disabled={!!cart.length||resuming||isScanning} onClick={()=>void resumeTicket(t.id)}>Retomar {t.label}</button>)}</div>
          {scanMessage&&<p role="status">{scanMessage}</p>}
        </section>
        {restored && cart.length > 0 && <p className="mb-3 rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-800">Carrinho recuperado. Preços e estoque serão conferidos ao concluir.</p>}
        {delivery&&<section className="space-y-2"><CustomerPicker value={customerId} onChange={id=>{setCustomerId(id);setAppliedCredit(null);desk.field("address",{street:"",number:"",district:"",city:"",state:"",zipCode:"",complement:""});desk.field("recipient","");}}/><label>Destinatário<input className="field-input" value={recipient} onChange={e=>desk.field("recipient",e.target.value)}/></label>
        {addresses.data?.length && !addresses.loading ? <select className="field-input" aria-label="Usar endereço salvo" value="" onChange={e=>{const a=addresses.data?.find(v=>v.id===e.target.value);if(a)desk.field("address",{street:a.street,number:a.number,city:a.city,state:a.state,zipCode:a.zipCode,complement:a.complement??"",district:a.district});}}><option value="">Usar endereço salvo…</option>{addresses.data.map(a=><option key={a.id} value={a.id}>{a.label} · {a.street}, {a.number}</option>)}</select>:null}
        {Object.entries({street:"Rua",number:"Número",district:"Bairro",city:"Cidade",state:"UF",zipCode:"CEP",complement:"Complemento"}).map(([k,l])=><label key={k}>{l}<input className="field-input" value={address[k as keyof DeliveryAddress]} onChange={e=>desk.field("address",{...address,[k]:e.target.value})}/></label>)}<label>Frete<MoneyInput value={freight} onChange={v=>desk.field("freight",v)}/></label></section>}
        {/* Search */}
        <div className="relative mb-3">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-gray-400"
            size={18}
          />
          <input
            ref={searchInputRef} disabled={resuming}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleScan();
              }
            }}
            placeholder="Leia o código de barras ou busque por nome, SKU, cor ou tamanho..."
            className="w-full rounded-xl border border-gray-300 bg-white py-3 pl-11 pr-20 text-sm shadow-sm transition focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
          />
          <kbd className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-gray-300 bg-gray-50 px-2 py-0.5 text-xs text-gray-500 sm:inline">
            Ctrl+K
          </kbd>
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-12 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              aria-label="Limpar busca"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Resultados de busca / Carrinho / Estado vazio */}
        {showResults && (
          <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2 text-xs text-gray-500">
              <span>{searchResults.length} resultado(s) para &quot;{search}&quot;</span>
              {isSearching && <Loader2 className="animate-spin" size={14} />}
            </div>
            <div className="flex-1 overflow-y-auto">
              {searchResults.length === 0 && !isSearching ? (
                <div className="flex h-full flex-col items-center justify-center p-12 text-center text-sm text-gray-400">
                  Nenhuma variante encontrada para &quot;{search}&quot;.
                </div>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {searchResults.map((v) => {
                    const available = getAvailable(v);
                    const price = num(v.product.basePrice) + num(v.additionalCost);
                    return (
                      <li key={v.id}>
                        <button
                          type="button"
                          disabled={available < 1}
                          onClick={() => addToCart(v)}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span
                            className="h-9 w-9 shrink-0 rounded-full border border-gray-200"
                            style={{ background: v.color.hexValue ?? "#e5e7eb" }}
                            title={v.color.name}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-gray-900">
                              {v.product.name}
                            </div>
                            <div className="truncate text-xs text-gray-500">
                              {v.sku} · {v.color.name} / {v.size.name} · Estoque: {available} UN
                            </div>
                            {v.barcode && (
                              <div className="truncate font-mono text-[11px] text-gray-400">
                                {v.barcode}
                              </div>
                            )}
                          </div>
                          <div className="text-right">
                            <div className="text-sm font-bold text-brand-700">
                              {formatBRL(price)}
                            </div>
                            {available < 1 && (
                              <div className="text-[10px] font-semibold text-red-600">
                                Sem estoque
                              </div>
                            )}
                          </div>
                          <Plus size={16} className="text-gray-400" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {showEmpty && (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white p-10 text-center">
            <Search size={36} className="mb-3 text-gray-300" />
            <p className="text-sm font-semibold text-gray-700">Comece uma nova venda</p>
            <p className="mt-1 max-w-xs text-xs text-gray-500">
              Use a busca acima ou pressione Ctrl+K para encontrar produtos por nome, SKU, cor ou tamanho.
            </p>
          </div>
        )}

        {showCart && <CartPanel cart={cart} itemCount={itemCount} clearCart={clearCart} changeQty={changeQty} setQty={setQty} removeFromCart={removeFromCart} />}
      </div>

      {/* ============== SIDEBAR DE PEDIDO (mobile: bottom bar fixa | desktop: aside) ============== */}
      <aside className="mobile-action-bar pdv-checkout flex shrink-0 flex-col gap-2 bg-white p-4 lg:sticky lg:top-24 lg:h-fit lg:w-80 lg:rounded-2xl lg:border lg:border-gray-200 lg:p-6">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={delivery} onChange={e=>setDelivery(e.target.checked)} />Pedido online · pagar na entrega</label>
        {/* Totais */}
        <div className="space-y-1.5 lg:space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-gray-600">Subtotal</span>
            <span className="font-semibold text-gray-900">{formatBRL(subtotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-gray-600">Desconto</span>
            <div className="flex items-center gap-2">
              <div className="inline-flex overflow-hidden rounded-lg border border-gray-300">
                <button
                  type="button"
                  onClick={() => setDiscountMode("AMOUNT")}
                  className={`px-2.5 py-1 text-xs font-semibold transition ${
                    discountMode === "AMOUNT"
                      ? "bg-brand-600 text-white"
                      : "bg-white text-gray-600 hover:bg-gray-50"
                  }`}
                  aria-pressed={discountMode === "AMOUNT"}
                >
                  R$
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountMode("PERCENT")}
                  className={`px-2.5 py-1 text-xs font-semibold transition ${
                    discountMode === "PERCENT"
                      ? "bg-brand-600 text-white"
                      : "bg-white text-gray-600 hover:bg-gray-50"
                  }`}
                  aria-pressed={discountMode === "PERCENT"}
                >
                  %
                </button>
              </div>
              {discountMode === "PERCENT" ? (
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  value={discountPercent}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "");
                    if (!digits) {
                      setDiscountPercent("0");
                      return;
                    }
                    setDiscountPercent(String(Math.min(100, Number(digits))));
                  }}
                  aria-label="Desconto em percentual"
                  className="w-20 rounded border border-gray-300 px-2 py-1 text-right text-sm focus:border-brand-500 focus:outline-none"
                />
              ) : (
                <MoneyInput
                  value={discountAmount}
                  onChange={setDiscountAmount}
                  aria-label="Desconto em reais"
                  className="w-24 rounded border border-gray-300 px-2 py-1 text-right text-sm focus:border-brand-500 focus:outline-none sm:w-28"
                />
              )}
            </div>
          </div>
        </div>

        {discountMode === "PERCENT" && manualDiscount > 0 && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-500">Desconto aplicado</span>
            <span className="font-semibold text-emerald-700">− {formatBRL(manualDiscount)}</span>
          </div>
        )}

        <hr className="my-0.5 border-gray-200 lg:my-1" />

        <div className="flex items-baseline justify-between">
          <span className="text-sm font-semibold text-gray-700">TOTAL</span>
          <span className="text-2xl font-bold text-brand-600 sm:text-3xl">{formatBRL(total)}</span>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        {receiptRetry && <div role="alert" className="rounded-lg border p-3 text-sm">
          Venda {receiptRetry.code} confirmada. Confira se o recibo saiu antes de reimprimir.
          <button type="button" className="btn-secondary" disabled={printing} onClick={async () => {
            setPrinting(true);
            try { await printSaleReceipt(receiptRetry); setReceiptRetry(null); }
            catch { /* A mensagem continua disponível para conferência. */ }
            finally { setPrinting(false); }
          }}>Reimprimir recibo</button>
          <button type="button" disabled={printing} onClick={() => setReceiptRetry(null)}>Dispensar</button>
        </div>}
        {success && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            {success}
          </div>
        )}

        <button
          type="button"
          onClick={()=>openPayment()}
          disabled={!cart.length || isScanning || resuming}
          className="mt-1 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50 lg:mt-auto lg:py-3.5"
        >
          <CreditCard size={18} />
          PAGAMENTO
        </button>
        {cart.length>0 && <div className="flex flex-wrap gap-2">{(["PIX","DEBIT","CASH"] as const).map(method=><button key={method} type="button" className="btn-secondary" disabled={isScanning||resuming} onClick={()=>openPayment(method)}>{method==="DEBIT"?"Débito":method==="CASH"?"Dinheiro":"Pix"} rápido</button>)}</div>}
      </aside>

      {/* ============== MODAL: NOVO CLIENTE ============== */}
      {showNewCustomer && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
          <div id="pos-new-customer" role="dialog" aria-modal="true" aria-label="Novo cliente" tabIndex={-1} className="w-full max-w-sm rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-xl sm:p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-gray-900">Novo cliente</h3>
              <button
                type="button"
                onClick={() => setShowNewCustomer(false)}
                className="rounded p-1 text-gray-500 hover:bg-gray-100"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Nome *
                </label>
                <input
                  autoFocus
                  value={newCust.name}
                  onChange={(e) => setNewCust({ ...newCust, name: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Telefone *
                </label>
                <input
                  value={newCust.phone}
                  onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })}
                  placeholder="11999999999"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewCustomer(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleCreateCustomer}
                disabled={
                  isCreatingCustomer ||
                  !newCust.name.trim() ||
                  !newCust.phone.replace(/\D/g, "")
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {isCreatingCustomer && <Loader2 className="animate-spin" size={14} />}
                Cadastrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============== MODAL: PAGAMENTO ============== */}
      {showPayment && (
        <div className="fixed inset-0 z-60 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4">
          <div id="pos-payment" inert={showNewCustomer} role="dialog" aria-modal="true" aria-label="Pagamento" tabIndex={-1} className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-xl sm:p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-gray-900">Pagamento</h3>
              <button
                type="button"
                onClick={() => setShowPayment(false)}
                className="rounded p-1 text-gray-500 hover:bg-gray-100"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mb-4 flex items-baseline justify-between border-b border-gray-200 pb-3">
              <span className="text-sm font-semibold text-gray-700">Total</span>
              <span className="text-3xl font-bold text-brand-600">{formatBRL(total)}</span>
            </div>

            {/* Cliente (opcional) */}
            <div className="mb-4 space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Cliente <span className="font-normal normal-case text-gray-400">(opcional)</span>
              </label>
              <div className="flex gap-1.5">
                {!delivery&&<CustomerPicker value={customerId} selectedName={customers.find((c)=>c.id===customerId)?.fullName} onChange={(id)=>{setCustomerId(id); if(appliedCredit?.customerId !== id) setAppliedCredit(null);}} />}
                <button
                  type="button"
                  disabled={delivery} onClick={() => setShowNewCustomer(true)}
                  className="rounded-lg border border-gray-300 p-2 text-gray-700 hover:bg-gray-50"
                  title="Cadastrar novo cliente"
                  aria-label="Novo cliente"
                >
                  <UserIcon size={16} />
                </button>
              </div>
            </div>

            {/* Vale-troca */}
            <div className="mb-4 space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Vale-troca <span className="font-normal normal-case text-gray-400">(opcional)</span>
              </label>
              {appliedCredit ? (
                <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <div className="flex items-center gap-2 text-xs text-emerald-800">
                    <Ticket size={14} />
                    <span className="font-semibold">{appliedCredit.code}</span>
                    <span>· saldo {formatBRL(Number(appliedCredit.remainingAmount))}</span>
                    <span>· usando {formatBRL(creditApplied)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAppliedCredit(null)}
                    className="rounded p-1 text-emerald-700 hover:bg-emerald-100"
                    aria-label="Remover vale-troca"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <div className="flex gap-1.5">
                  <input
                    value={creditCodeInput}
                    onChange={(e) => setCreditCodeInput(e.target.value.toUpperCase())}
                    placeholder="Código do vale (ex.: VLT-2608-XXXXXX)"
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm uppercase focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
                  />
                  <button
                    type="button"
                    onClick={validateStoreCredit}
                    disabled={isValidatingCredit || !creditCodeInput.trim()}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {isValidatingCredit ? (
                      <Loader2 className="animate-spin" size={14} />
                    ) : (
                      <Ticket size={14} />
                    )}
                    Aplicar
                  </button>
                </div>
              )}
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2">
              {PAY_METHODS.map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => addPayment(m.value)}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-3 text-sm font-medium transition hover:border-brand-500 hover:bg-brand-50"
                  >
                    <Icon size={16} /> {m.label}
                  </button>
                );
              })}
            </div>

            {payments.length > 0 && (
              <div className="mb-4 space-y-2">
                {payments.map((p) => {
                  const meta = PAY_METHODS.find((m) => m.value === p.method)!;
                  return (
                    <div key={p.uid} className="flex items-center gap-2">
                      <span className="rounded-full border border-brand-300 bg-brand-50 px-2 py-1 text-xs font-medium text-brand-700">
                        {meta.label}
                      </span>
                      <MoneyInput
                        value={p.amount}
                        onChange={(v) => updatePayment(p.uid, { amount: v })}
                        className="flex-1 rounded border border-gray-300 px-2 py-1 text-right text-sm focus:border-brand-500 focus:outline-none"
                      />
                      {p.method === "CREDIT" && (
                        <select
                          value={p.installments}
                          onChange={(e) =>
                            updatePayment(p.uid, { installments: Number(e.target.value) })
                          }
                          className="rounded border border-gray-300 px-1 py-1 text-xs"
                          aria-label="Parcelas"
                        >
                          {Array.from({ length: 12 }, (_, k) => k + 1).map((n) => (
                            <option key={n} value={n}>
                              {n}x
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() => removePayment(p.uid)}
                        className="rounded p-1 text-red-500 hover:bg-red-50"
                        aria-label="Remover"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mb-4 space-y-1 border-t border-gray-200 pt-3 text-sm">
              {creditApplied > 0 && (
                <>
                  <div className="flex justify-between text-emerald-700">
                    <span>Vale-troca</span>
                    <span className="font-semibold">− {formatBRL(creditApplied)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">A pagar</span>
                    <span className="font-semibold text-gray-900">{formatBRL(toPay)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between">
                <span className="text-gray-600">{delivery ? "Previsto na entrega" : "Pago"}</span>
                <span className="font-semibold text-gray-900">{formatBRL(paidAmount)}</span>
              </div>
              {missing > 0.01 && (
                <div className="flex justify-between text-red-600">
                  <span>Falta</span>
                  <span className="font-semibold">{formatBRL(missing)}</span>
                </div>
              )}
              {change > 0.01 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Troco</span>
                  <span className="font-semibold">{formatBRL(change)}</span>
                </div>
              )}
            </div>

            {error && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={finalize}
              disabled={isSubmitting || (payments.length === 0 && toPay > 0.01) || missing > 0.01}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3.5 text-sm font-bold text-white shadow-lg transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="animate-spin" size={16} />
              ) : (
                <Check size={16} />
              )}
              {delivery ? "Registrar pedido para entrega" : "Finalizar Venda"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
