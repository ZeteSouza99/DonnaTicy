"use client";
import { SaleAction } from "@/components/pos/sale-action";
import { useRemoteLoad } from "@/hooks/use-remote-load";

import { useState, useCallback } from "react";
import { useRouter, useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { clientFetch } from "@/lib/client-fetch";
import { LoadingSpinner, ErrorMessage } from "@/components/ui/feedback";
import { printSaleReceipt } from "@/lib/print";
import { fromCents, toCents } from "@/lib/money";

interface OrderItem {
  id: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  variant: {
    sku: string;
    product: { name: string };
    color: { name: string };
    size: { name: string };
  };
}

interface Order {
  shippingAddress?:{recipient?:string;street?:string;number?:string;complement?:string;district?:string;city?:string;state?:string;zipCode?:string};
  id: string;
  publicToken?: string | null;
  pixReportedAt?: string | null;
  code: string;
  status: string;
  payOnDelivery: boolean;
  cancelReason?: string;
  paidAt?: string;
  payments: {id:string;method:string;installments:number;grossAmount:number;status:string}[];
  channel: string;
  subtotal: number;
  total: number;
  discountTotal: number;
  shippingCost: number;
  notes: string | null;
  placedAt: string;
  customer?: { fullName: string; phone: string; email: string | null };
  seller?: { name: string } | null;
  coupon?: { code: string } | null;
  usedStoreCredit?: { code: string } | null;
  usedStoreCreditAmount?: number | null;
  location?: { name: string };
  items?: OrderItem[];
  cancellationRefund?: { id: string; amount: number; status: string } | null;
}

const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Rascunho",
  PENDING_PAYMENT: "Aguardando Pgto",
  PAID: "Pago",
  PICKING: "Separação",
  PACKED: "Empacotado",
  SHIPPED: "Enviado",
  IN_TRANSIT: "Em Trânsito",
  OUT_FOR_DELIVERY: "Saiu p/ Entrega",
  DELIVERED: "Entregue",
  CANCELLED: "Cancelado",
  RETURNED: "Devolvido",
};

const STATUS_COLORS: Record<string, string> = {
  DRAFT: "bg-gray-100 text-gray-700",
  PENDING_PAYMENT: "bg-yellow-100 text-yellow-800",
  PAID: "bg-blue-100 text-blue-800",
  PICKING: "bg-indigo-100 text-indigo-800",
  PACKED: "bg-purple-100 text-purple-800",
  SHIPPED: "bg-cyan-100 text-cyan-800",
  IN_TRANSIT: "bg-teal-100 text-teal-800",
  OUT_FOR_DELIVERY: "bg-lime-100 text-lime-800",
  DELIVERED: "bg-green-100 text-green-800",
  CANCELLED: "bg-red-100 text-red-800",
  RETURNED: "bg-orange-100 text-orange-800",
};

const NEXT_STATUS: Record<string, string[]> = {
  DRAFT: ["PENDING_PAYMENT", "CANCELLED"],
  PENDING_PAYMENT: ["PAID", "CANCELLED"],
  PAID: ["PICKING", "CANCELLED"],
  PICKING: ["PACKED", "CANCELLED"],
  PACKED: ["SHIPPED"],
  SHIPPED: ["IN_TRANSIT"],
  IN_TRANSIT: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
};

/** Pedido do site: só o próximo passo, com o nome do que a loja faz de verdade. */
const ONLINE_NEXT: Record<string, { status: string; label: string }> = {
  PENDING_PAYMENT: { status: "PAID", label: "Pix recebido" },
  PAID: { status: "PICKING", label: "Peças separadas" },
  PICKING: { status: "OUT_FOR_DELIVERY", label: "Saiu para entrega" },
  OUT_FOR_DELIVERY: { status: "DELIVERED", label: "Entregue" },
};

export default function PedidoDetalhePage(): React.ReactNode {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;

  const [order, setOrder] = useState<Order | null>(null);
  const [receiving,setReceiving]=useState(false);
  const [received,setReceived]=useState<Record<string,{method:string;amount:string;installments:number}>>({});
  const [cancelling,setCancelling]=useState(false);
  const [ticketSent, setTicketSent] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRemote = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await clientFetch<Order>(`/api/orders/${id}`, { signal });
      setError(null);
      setOrder(data);
    } catch (err) {
      if (signal.aborted) return;
      setError(err instanceof Error ? err.message : "Erro ao carregar pedido.");
    }
  }, [id]);

  const { loading: isLoading, refresh: fetchOrder } = useRemoteLoad(loadRemote);
  async function reprint() {
    setIsUpdating(true);
    setError(null);
    try {
      const current = await clientFetch<Order>(`/api/orders/${id}`, { cache: "no-store" });
      setOrder(current);
      if (current.status === "CANCELLED") throw new Error("A venda foi cancelada.");
      const labels: Record<string, string> = { CASH:"Dinheiro", PIX:"Pix", DEBIT:"Débito", CREDIT:"Crédito" };
      await printSaleReceipt({
        reprint:true, code:current.code, createdAt:current.placedAt, customerName:current.customer?.fullName,
        sellerName:current.seller?.name, subtotal:Number(current.subtotal), shippingCost:Number(current.shippingCost),
        discountTotal:Number(current.discountTotal), total:Number(current.total), couponCode:current.coupon?.code,
        usedStoreCreditAmount:Number(current.usedStoreCreditAmount ?? 0), storeCreditCode:current.usedStoreCredit?.code,
        items:(current.items ?? []).map(i => ({name:i.variant.product.name, color:i.variant.color.name, size:i.variant.size.name,
          quantity:i.quantity, unitPrice:Number(i.unitPrice), totalPrice:fromCents(toCents(Number(i.unitPrice))*i.quantity)})),
        payments:current.payments.filter(p => p.status === "CONFIRMED" || p.status === "PENDING").map(p => ({
          label:(p.status === "PENDING" ? "Previsto · " : "") + (labels[p.method] ?? p.method), amount:Number(p.grossAmount), installments:p.installments,
        })),
      });
    } catch (err) { setError(err instanceof Error ? err.message : "Falha ao reimprimir o comprovante."); }
    finally { setIsUpdating(false); }
  }

  async function reprintTicket(): Promise<void> {
    setIsUpdating(true);
    setError(null);
    try {
      await clientFetch(`/api/online-store/orders/${id}/print`, { method: "POST" });
      setTicketSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao enviar a ficha.");
    } finally {
      setIsUpdating(false);
    }
  }

  async function handleStatusChange(newStatus: string): Promise<void> {
    if(newStatus==="DELIVERED" && order?.payOnDelivery && !order.paidAt){setReceived(Object.fromEntries(order.payments.map(p=>[p.id,{method:p.method,amount:String(p.grossAmount),installments:p.installments}])));setReceiving(true);return;}
    if (newStatus === "CANCELLED") {setCancelling(true);return;}
    setIsUpdating(true);
    setError(null);
    try {
      await clientFetch(`/api/orders/${id}`, {
        method: "PATCH",
        body: { status: newStatus },
      });
      await fetchOrder();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao atualizar status.");
    } finally {
      setIsUpdating(false);
    }
  }

  const formatCurrency = (v: number): string =>
    v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  if (isLoading) return <LoadingSpinner />;
  if (error && !order) return <ErrorMessage message={error} onRetry={fetchOrder} />;
  if (!order) return null;

  const onlineNext = order.publicToken ? ONLINE_NEXT[order.status] : undefined;
  const possibleStatuses = onlineNext ? ["CANCELLED"] : [...(NEXT_STATUS[order.status] ?? []), ...(order.payOnDelivery && order.status==="PENDING_PAYMENT"?["PICKING"]:[])];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => router.back()} className="rounded-lg p-2 hover:bg-gray-100" aria-label="Voltar">
          <ArrowLeft size={20} />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Pedido {order.code}</h1>
          <p className="text-sm text-gray-500">{new Date(order.placedAt).toLocaleString("pt-BR")}</p>
        </div>
        {order.status !== "CANCELLED" && <button type="button" className="btn-secondary ml-auto" disabled={isUpdating} onClick={reprint}>Reimprimir comprovante</button>}
      </div>

      {error && <ErrorMessage message={error} />}

      {order.publicToken && order.status !== "CANCELLED" && (
        <section className="panel space-y-3">
          <h2 className="font-semibold">Pedido do site{order.status === "PENDING_PAYMENT" && (order.pixReportedAt ? ": a cliente avisou que fez o Pix" : ": aguardando o Pix")}</h2>
          {order.status === "PENDING_PAYMENT" && <p className="text-sm text-gray-600">Confira no app do banco se {formatCurrency(order.total)} caiu. Confirme só depois de ver o valor na conta.</p>}
          <div className="flex flex-wrap gap-3">
            {onlineNext && <button type="button" className="btn-primary" disabled={isUpdating} onClick={() => void handleStatusChange(onlineNext.status)}>{onlineNext.label}</button>}
            {(order.pixReportedAt || order.paidAt) && <button type="button" className="btn-secondary" disabled={isUpdating || ticketSent} onClick={() => void reprintTicket()}>{ticketSent ? "Ficha enviada à impressora" : "Imprimir ficha de novo"}</button>}
          </div>
        </section>
      )}

      <section className="panel p-4"><h2 className="font-semibold">Pagamento{order.payOnDelivery && !order.paidAt ? " previsto na entrega" : ""}</h2>
        {order.payments.map(p=><p key={p.id}>{({CREDIT:"Crédito",DEBIT:"Débito",CASH:"Dinheiro",PIX:"Pix"} as Record<string,string>)[p.method] ?? p.method} · {formatCurrency(p.grossAmount)}{p.installments>1 && ` · ${p.installments}x`}</p>)}
      </section>
      {(order.payOnDelivery||order.publicToken)&&<section className="panel space-y-2"><h2>Ficha de entrega</h2><p>{order.shippingAddress?.recipient??order.customer?.fullName} · {order.customer?.phone}</p><p>{order.shippingAddress?[order.shippingAddress.street,order.shippingAddress.number,order.shippingAddress.complement,order.shippingAddress.district,order.shippingAddress.city,order.shippingAddress.state,order.shippingAddress.zipCode].filter(Boolean).join(", "):"Endereço não informado"}</p><p>Frete: {formatCurrency(order.shippingCost)}</p></section>}
      {receiving&&<section className="panel space-y-2"><h2>Conferir recebimento na entrega</h2>{order.payments.filter(p=>p.status==="PENDING").map(p=>{const r=received[p.id];return <div key={p.id} className="flex flex-wrap gap-2"><label>Valor recebido<input type="number" className="field-input" min="0" step=".01" value={r.amount} onChange={e=>setReceived({...received,[p.id]:{...r,amount:e.target.value}})}/></label><label>Forma recebida<select className="field-input" value={r.method} onChange={e=>setReceived({...received,[p.id]:{...r,method:e.target.value}})}>{Object.entries({PIX:"Pix",CASH:"Dinheiro",DEBIT:"Débito",CREDIT:"Crédito"}).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label>{r.method==="CREDIT"&&<label>Parcelas<input type="number" min="1" max="24" value={r.installments} onChange={e=>setReceived({...received,[p.id]:{...r,installments:Number(e.target.value)}})}/></label>}</div>})}
      <button className="btn-primary" disabled={isUpdating} onClick={async()=>{setIsUpdating(true);try{await clientFetch("/api/orders/"+id,{method:"PATCH",body:{action:"receiveDelivery",payments:order.payments.filter(p=>p.status==="PENDING").map(p=>({id:p.id,previousMethod:p.method,...received[p.id],amount:Number(received[p.id].amount)}))}});setReceiving(false);await fetchOrder();}catch(e){setError(e instanceof Error?e.message:"Falha ao receber.");}finally{setIsUpdating(false);}}}>Confirmar valor recebido e entrega</button></section>}
      {cancelling && <SaleAction order={order} action="cancel" onClose={()=>setCancelling(false)} onSaved={()=>{setCancelling(false);void fetchOrder()}}/>}
      {order.cancelReason && <p>Motivo do cancelamento: {order.cancelReason}</p>}
      {order.status === "CANCELLED" && order.cancellationRefund?.status === "PENDING" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Pedido cancelado. Reembolso de {formatCurrency(order.cancellationRefund.amount)} pendente no Financeiro.
          <a className="underline" href={"/dashboard/financeiro?entryId="+order.cancellationRefund.id}>Abrir lançamento do reembolso</a>. A baixa deve ser registrada após a devolução do dinheiro; não há estorno bancário automático.
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="space-y-4 rounded-lg border bg-white p-6">
          <h2 className="text-lg font-semibold text-gray-900">Informações</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-gray-500">Status</dt>
              <dd><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_COLORS[order.status] ?? "bg-gray-100 text-gray-700"}`}>{STATUS_LABELS[order.status] ?? order.status}</span></dd>
            </div>
            <div className="flex justify-between"><dt className="text-gray-500">Canal</dt><dd>{order.publicToken ? "Site" : order.channel}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-500">Local</dt><dd>{order.location?.name ?? "—"}</dd></div>
          </dl>

          {possibleStatuses.length > 0 && (
            <div className="border-t pt-4">
              <p className="mb-2 text-xs font-medium text-gray-500">Avançar para:</p>
              <div className="flex flex-wrap gap-2">
                {possibleStatuses.map((s) => (
                  <button key={s} disabled={isUpdating} onClick={() => handleStatusChange(s)}
                    className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium hover:bg-gray-50 disabled:opacity-50">
                    {STATUS_LABELS[s] ?? s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4 rounded-lg border bg-white p-6">
          <h2 className="text-lg font-semibold text-gray-900">Cliente</h2>
          {order.customer ? (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-gray-500">Nome</dt><dd>{order.customer.fullName}</dd></div>
              <div className="flex justify-between"><dt className="text-gray-500">Telefone</dt><dd>{order.customer.phone}</dd></div>
              <div className="flex justify-between"><dt className="text-gray-500">E-mail</dt><dd>{order.customer.email ?? "—"}</dd></div>
            </dl>
          ) : (
            <p className="text-sm text-gray-400">Sem cliente vinculado.</p>
          )}
        </div>
      </div>

      <div className="space-y-4 rounded-lg border bg-white p-6">
        <h2 className="text-lg font-semibold text-gray-900">Itens</h2>
        {order.items && order.items.length > 0 ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-gray-500">
                <th className="pb-2">SKU</th>
                <th className="pb-2">Produto</th>
                <th className="pb-2 text-center">Qtd</th>
                <th className="pb-2 text-right">Unit.</th>
                <th className="pb-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id} className="border-b">
                  <td className="py-2 font-mono text-xs">{item.variant.sku}</td>
                  <td className="py-2">{item.variant.product.name} — {item.variant.color.name}/{item.variant.size.name}</td>
                  <td className="py-2 text-center">{item.quantity}</td>
                  <td className="py-2 text-right">{formatCurrency(item.unitPrice)}</td>
                  <td className="py-2 text-right font-medium">{formatCurrency(item.totalPrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-gray-400">Nenhum item encontrado.</p>
        )}

        <div className="border-t pt-4 text-sm">
          <div className="flex justify-between"><span className="text-gray-500">Subtotal</span><span>{formatCurrency(order.subtotal)}</span></div>
          <div className="flex justify-between"><span className="text-gray-500">Desconto</span><span>- {formatCurrency(order.discountTotal)}</span></div>
          <div className="flex justify-between"><span className="text-gray-500">Frete</span><span>{formatCurrency(order.shippingCost)}</span></div>
          <div className="mt-2 flex justify-between border-t pt-2 font-bold"><span>Total</span><span>{formatCurrency(order.total)}</span></div>
        </div>
      </div>

      {order.notes && (
        <div className="rounded-lg border bg-white p-6">
          <h2 className="text-lg font-semibold text-gray-900">Observações</h2>
          <p className="mt-2 text-sm text-gray-600">{order.notes}</p>
        </div>
      )}
    </div>
  );
}
