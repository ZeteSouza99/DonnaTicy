"use client";

import { useEffect, useState } from "react";
import { useApiQuery } from "@/hooks/use-api-query";
import { useDebounce } from "@/hooks/use-debounce";
import Link from "next/link";
import { useSessionUser } from "@/components/layout/session-context";
import { can } from "@/lib/permissions";
import { AlertTriangle, X, Pencil, Check, Loader2, Trash2 } from "lucide-react";
import type { ChangeEvent } from "react";
import { clientFetch } from "@/lib/client-fetch";
import { LoadingSpinner, EmptyState, ErrorMessage } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { VariantEntryDialog } from "@/components/inventory/variant-entry-dialog";
import { stockGroups, stockGroupLabels, stockStatuses, stockStatusLabels,stockUnits } from "@/lib/stock-filters";
import { GroupedStock,type GroupedProduct } from "@/components/inventory/grouped-stock";

type Choice = {id:string;name:string};
const initialFilters={group:"",kind:"",status:"",flavor:"",categoryId:"",colorId:"",sizeId:"",locationId:""};
function FilterSelect({label,value,onChange,all,options}:{label:string;value:string;onChange:(v:string)=>void;all:string;options:Choice[]}){
  return <label className="text-sm"><span className="field-label">{label}</span>
    <select aria-label={label} className="field-input" value={value} onChange={e=>onChange(e.target.value)}>
      <option value="">{all}</option>{options.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
    </select></label>;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StockPosition {
  updatedAt: string;
  id: string;
  quantity: number;
  reservedQty: number;
  minStock: number;
  safetyStock: number;
  maxStock: number;
  variant: {
    id: string;
    sku: string;
    flavor:string|null;
    product: { id: string; name: string; simple:boolean; isActive:boolean; saleUnit:string;category:{stockGroup:string} };
    color: { name: string; hexValue?: string };
    size: { name: string };
  };
  location: { id: string; name: string };
}

interface StockResponse {
  products:GroupedProduct[];
  summary:{models:number;physical:number;reserved:number;available:number};
  data: StockPosition[];
  total: number;
  page: number;
  totalPages: number;
}

interface EditValues {
  expectedQuantity: number;
  expectedUpdatedAt: string;
  quantity: number;
  minStock: number;
  safetyStock: number;
  maxStock: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const INPUT_CELL =
  "w-20 rounded border border-brand-300 bg-brand-50 px-2 py-1 text-sm text-center focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500";

function statusBadge(s: StockPosition): React.ReactNode {
  const available = s.quantity - s.reservedQty;
  if (available <= 0)
    return <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700"><AlertTriangle size={12} /> Sem estoque</span>;
  if (s.minStock > 0 && available <= s.minStock)
    return <span className="text-xs font-semibold text-orange-600">Abaixo do mínimo</span>;
  if (s.safetyStock > 0 && available <= s.safetyStock)
    return <span className="text-xs font-semibold text-yellow-600">Atenção</span>;
  return <span className="text-xs font-semibold text-green-600">OK</span>;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function EstoquePage(): React.ReactNode {
  const user = useSessionUser();

  const [filters,setFilters]=useState(initialFilters);
  const [view,setView]=useState("positions");
  const [sort,setSort]=useState("recent");
  const [limit,setLimit]=useState(20);
  const [page, setPage] = useState(1);
  const [entry,setEntry] = useState<StockPosition|null>(null);

  // Editing state: maps stockPosition.id → edited values
  const [editingIds, setEditingIds] = useState<Set<string>>(new Set());
  const [editValues, setEditValues] = useState<Record<string, EditValues>>({});
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});

  // Bulk selection state (guarda productIds)
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [search,setSearch] = useState("");
  const term = useDebounce(search,250);
  const query = new URLSearchParams({page:String(page),limit:String(limit),search:term,view,sort});
  for(const [key,value] of Object.entries(filters)) if(value) query.set(key,value);
  const {data:stock,loading:isLoading,error,refresh:fetchStock} = useApiQuery<StockResponse>(`/api/inventory/stock?${query}`);
  const {data:locations} = useApiQuery<{data:Array<{id:string;name:string}>}>("/api/inventory/locations?limit=100");
  const categories=useApiQuery<{data:Choice[]}>("/api/catalog/categories?limit=500");
  const dimensions=useApiQuery<{colors:Choice[];sizes:Choice[];flavors:Choice[]}>("/api/inventory/filter-options","no-store");
  useEffect(()=>{
    if(new URLSearchParams(window.location.search).get("belowMin")==="true")setFilters(f=>({...f,status:"low"}));
    try{const saved=Number(localStorage.getItem("donnaticy.stock.pageSize"));if([20,50,100].includes(saved))setLimit(saved);}catch{}
  },[]);
  useEffect(() => { setSelectedProductIds(new Set()); setDeleteError(null); }, [filters, page, search, limit,view,sort]);
  useEffect(()=>{
    if(!isLoading && !error && stock && page>Math.max(1,stock.totalPages))setPage(Math.max(1,stock.totalPages));
  },[isLoading,error,stock,page]);
  function filter(key:keyof typeof initialFilters,value:string){
    setFilters(f=>{
      const next={...f,[key]:value};
      if((key==="group" && value==="SUPPLEMENT") || (key==="flavor" && value)){next.colorId="";next.sizeId="";}
      if((key==="group" && value && value!=="SUPPLEMENT") || ((key==="colorId" || key==="sizeId") && value))next.flavor="";
      return next;
    });
    setPage(1);
  }
  function resize(value:number){
    setLimit(value);setPage(1);try{localStorage.setItem("donnaticy.stock.pageSize",String(value));}catch{}
  }
  const loadingResults=isLoading || term!==search;

  // ---------------------------------------------------------------------------
  // Exclusão de produtos
  // ---------------------------------------------------------------------------

  function toggleProduct(productId: string): void {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId); else next.add(productId);
      return next;
    });
  }

  function toggleAll(e: ChangeEvent<HTMLInputElement>): void {
    const ids = stock?.data.map((sp) => sp.variant.product.id) ?? [];
    setSelectedProductIds(e.target.checked ? new Set(ids) : new Set());
  }

  async function deleteProducts(ids: string[], label: string): Promise<void> {
    if (ids.length === 0) return;
    if (!confirm(`Excluir ${label}? Todas as variantes e posições de estoque serão removidas. Esta ação não pode ser desfeita.`)) return;

    setIsDeleting(true);
    setDeleteError(null);
    try {
      await clientFetch("/api/catalog/products/bulk-delete", { method: "POST", body: { ids } });
      setSelectedProductIds(new Set());
      await fetchStock();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Erro ao excluir os produtos.");
    } finally {
      setIsDeleting(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Edit helpers
  // ---------------------------------------------------------------------------

  function startEditing(sp: StockPosition): void {
    setEditingIds((prev) => new Set(prev).add(sp.id));
    setEditValues((prev) => ({
      ...prev,
      [sp.id]: {
        expectedQuantity: sp.quantity,
        expectedUpdatedAt: sp.updatedAt,
        quantity: sp.quantity,
        minStock: sp.minStock,
        safetyStock: sp.safetyStock,
        maxStock: sp.maxStock,
      },
    }));
    setSaveErrors((prev) => {
      const next = { ...prev };
      delete next[sp.id];
      return next;
    });
  }

  function cancelEditing(id: string): void {
    setEditingIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setEditValues((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setSaveErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  function updateField(id: string, field: "quantity" | "minStock" | "safetyStock" | "maxStock", value: string): void {
    const num = value === "" ? 0 : parseInt(value, 10);
    if (isNaN(num) || num < 0) return;
    setEditValues((prev) => ({
      ...prev,
      [id]: { ...prev[id], [field]: num },
    }));
  }

  async function saveRow(id: string): Promise<void> {
    const values = editValues[id];
    if (!values) return;

    setSavingIds((prev) => new Set(prev).add(id));
    setSaveErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });

    try {
      await clientFetch<StockPosition>(`/api/inventory/stock/${id}`, {
        method: "PATCH",
        body: values,
      });

      fetchStock();

      cancelEditing(id);
    } catch (err) {
      setSaveErrors((prev) => ({
        ...prev,
        [id]: err instanceof Error ? err.message : "Erro ao salvar.",
      }));
    } finally {
      setSavingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const pageProductIds = [...new Set(stock?.data.map((sp) => sp.variant.product.id) ?? [])];
  const allPageSelected = pageProductIds.length > 0 && pageProductIds.every((id) => selectedProductIds.has(id));
  const somePageSelected = pageProductIds.some((id) => selectedProductIds.has(id));

  return (
    <div className="space-y-6">
      <div className="page-heading">
        <h1 className="text-2xl font-bold text-gray-900">Gestão de Estoque</h1>
        <Link className="btn-secondary" href="/dashboard/estoque/contagem">Contagem física</Link><Link className="btn-secondary" href="/dashboard/compras/reposicao">Sugerir reposição</Link><Link className="btn-secondary" href="/dashboard/estoque/lotes">Lotes e validade</Link>
        {entry && <VariantEntryDialog product={entry.variant.product} location={entry.location} userId={user.id}
          onClose={()=>setEntry(null)} onReceived={fetchStock}/>}
        <div className="flex flex-wrap gap-2">
          {can(user.role,"imports","write")&&<Link href="/dashboard/catalogo/importar" className="btn-secondary">Receber por nota ou planilha</Link>}
          {can(user.role,"inventory","write")&&<Link href="/dashboard/estoque/movimentar" className="btn-primary">Movimentar estoque</Link>}
        </div>
      </div>

      <section aria-label="Filtros de estoque" className="grid gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="sm:col-span-2"><span className="field-label">Buscar no estoque</span><input aria-label="Buscar estoque por produto ou SKU" className="field-input" placeholder="Nome, código do produto, SKU ou EAN" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></label>
        <FilterSelect label="Grupo de produtos" all="Todos os grupos" options={stockGroups.map(id=>({id,name:stockGroupLabels[id]}))} value={filters.group} onChange={v=>filter("group",v)}/>
        <FilterSelect label="Tipo de cadastro" all="Todos os cadastros" options={[{id:"simple",name:"Produto simples"},{id:"grade",name:"Com grade"}]} value={filters.kind} onChange={v=>filter("kind",v)}/>
        <FilterSelect label="Situação do estoque" all="Todas as situações" options={stockStatuses.map(id=>({id,name:stockStatusLabels[id]}))} value={filters.status} onChange={v=>filter("status",v)}/>
        <FilterSelect label="Categoria" all="Todas as categorias" options={categories.data?.data??[]} value={filters.categoryId} onChange={v=>filter("categoryId",v)}/>
        {filters.group!=="SUPPLEMENT"&&<><FilterSelect label="Cor" all="Todas as cores" options={dimensions.data?.colors??[]} value={filters.colorId} onChange={v=>filter("colorId",v)}/>
        <FilterSelect label="Tamanho" all="Todos os tamanhos" options={dimensions.data?.sizes??[]} value={filters.sizeId} onChange={v=>filter("sizeId",v)}/></>}
        {(!filters.group||filters.group==="SUPPLEMENT")&&<FilterSelect label="Sabor" all="Todos os sabores" options={dimensions.data?.flavors??[]} value={filters.flavor} onChange={v=>filter("flavor",v)}/>}
        <label><span className="field-label">Visualização</span><select aria-label="Visualização" className="field-input" value={view} onChange={e=>{setView(e.target.value);setPage(1);}}>
          <option value="positions">Por SKU</option><option value="products">Agrupar por produto</option></select></label>
        <label><span className="field-label">Ordenar por</span><select aria-label="Ordenar por" className="field-input" value={sort} onChange={e=>{setSort(e.target.value);setPage(1);}}>
          <option value="recent">Atualização mais recente</option><option value="lowest">Menor saldo disponível</option></select></label>
        {(locations?.data.length??0)>1 && <FilterSelect label="Local de estoque" all="Todos os locais" options={locations?.data??[]} value={filters.locationId} onChange={v=>filter("locationId",v)}/>}
        <div className="flex flex-wrap items-end justify-between gap-3 sm:col-span-2 lg:col-span-4">
          <p role="status" className="text-sm text-gray-600">{loadingResults?"Consultando estoque…":!error && stock ? stock.total>0 ? `Exibindo ${(page-1)*limit+1}–${Math.min(page*limit,stock.total)} de ${stock.total} ${view==="products"?"produtos":"posições"}` : "Nenhum resultado" : ""}</p>
          <div className="flex items-end gap-3">
            {(search || Object.values(filters).some(Boolean))&&<button className="btn-secondary" onClick={()=>{setSearch("");setFilters(initialFilters);setPage(1);}}>Limpar filtros</button>}
            <label><span className="field-label">Itens por página</span><select aria-label="Itens por página" className="field-input" value={limit} onChange={e=>resize(Number(e.target.value))}>{[20,50,100].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
          </div>
        </div>
        {[categories,dimensions].map((list,index)=>list.error&&<ErrorMessage key={index} message={list.error} onRetry={list.refresh}/>)}
      </section>
      <div role="group" aria-label="Atalhos de reposição" className="flex flex-wrap gap-2">
        {([["last","Última unidade"],["empty","Esgotados"],["low","No mínimo"]] as const).map(([id,label])=><button type="button" key={id} aria-pressed={filters.status===id}
          className={filters.status===id?"btn-primary":"btn-secondary"} onClick={()=>filter("status",filters.status===id?"":id)}>{label}</button>)}
      </div>
      {!loadingResults && !error && stock && <dl aria-label="Resumo do estoque filtrado" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {([["Produtos diferentes",stock.summary.models],["Unidades físicas",stock.summary.physical],["Reservadas",stock.summary.reserved],["Disponíveis para venda",stock.summary.available]] as const).map(([label,n])=><div key={label} className="rounded-xl border bg-white p-4"><dt className="text-sm text-gray-600">{label}</dt><dd className="text-2xl font-semibold">{n.toLocaleString("pt-BR")}</dd></div>)}
      </dl>}
      {!loadingResults && !error && stock && view==="products" && stock.products.length>0 && <section>
        <GroupedStock products={stock.products} locationId={filters.locationId}/>
        <Pagination page={page} totalPages={stock.totalPages} onPageChange={setPage}/>
      </section>}

      {!loadingResults && selectedProductIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium text-red-800">
              {selectedProductIds.size} produto(s) selecionado(s)
            </span>
            <button
              onClick={() => setSelectedProductIds(new Set())}
              disabled={isDeleting}
              className="text-sm text-red-700 underline underline-offset-2 hover:text-red-900 disabled:opacity-50"
            >
              Limpar seleção
            </button>
            {deleteError && <span className="text-sm text-red-600">{deleteError}</span>}
          </div>
          <button
            onClick={() => deleteProducts([...selectedProductIds], `${selectedProductIds.size} produto(s) selecionado(s)`)}
            disabled={isDeleting}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-50"
          >
            {isDeleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
            Excluir selecionados
          </button>
        </div>
      )}

      {isLoading && !stock && <LoadingSpinner />}
      {error && <ErrorMessage message={error} onRetry={fetchStock} />}

      {!loadingResults && !error && stock && stock.total === 0 && (
        <EmptyState title="Nenhuma posição de estoque" description="Nenhum item encontrado com os filtros selecionados." />
      )}

      {!loadingResults && !error && stock && stock.data.length > 0 && (
        <div className="rounded-lg border bg-white">
          <div className="overflow-x-auto">
            <table className="responsive-table w-full text-sm">
              <thead>
                <tr className="border-b bg-gray-50 text-left text-xs font-medium uppercase text-gray-500">
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      ref={(el) => { if (el) el.indeterminate = !allPageSelected && somePageSelected; }}
                      onChange={toggleAll}
                      aria-label="Selecionar todos os produtos desta página"
                      className="h-4 w-4 cursor-pointer rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                    />
                  </th>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Produto</th>
                  <th className="px-4 py-3">Cor / sabor</th>
                  <th className="px-4 py-3">Tam.</th>
                  <th className="px-4 py-3">Local</th>
                  <th className="px-4 py-3 text-center">Físico</th>
                  <th className="px-4 py-3 text-center">Reservado</th>
                  <th className="px-4 py-3 text-center">Disponível</th>
                  <th className="px-4 py-3 text-center">Mín.</th>
                  <th className="px-4 py-3 text-center">Segur.</th>
                  <th className="px-4 py-3 text-center">Máx.</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 w-28 text-center">Ações</th>
                </tr>
              </thead>
              <tbody>
                {stock.data.map((sp) => {
                  const isEditing = editingIds.has(sp.id);
                  const isSaving = savingIds.has(sp.id);
                  const rowError = saveErrors[sp.id];
                  const vals = editValues[sp.id];
                  const selected = selectedProductIds.has(sp.variant.product.id);

                  return (
                    <tr key={sp.id} className={`border-b hover:bg-gray-50 ${isEditing ? "bg-brand-50" : ""} ${selected ? "bg-brand-50/50" : ""} ${rowError ? "bg-red-50" : ""}`}>
                      <td data-label="Selecionar" className="w-10 px-4 py-2">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleProduct(sp.variant.product.id)}
                          disabled={isDeleting}
                          aria-label={`Selecionar ${sp.variant.product.name}`}
                          className="h-4 w-4 cursor-pointer rounded border-gray-300 text-brand-600 focus:ring-brand-500 disabled:opacity-50"
                        />
                      </td>
                      <td data-label="SKU" className="px-4 py-2 font-mono text-xs text-gray-700">{sp.variant.sku}</td>
                      <td data-label="Produto" className="px-4 py-2">{sp.variant.product.name}</td>
                      <td data-label="Cor / sabor" className="px-4 py-2">
                        {sp.variant.product.category.stockGroup==="SUPPLEMENT"?sp.variant.flavor??"—":
                        <span className="inline-flex items-center gap-1.5">
                          {sp.variant.color.hexValue && (
                            <span className="inline-block h-3 w-3 rounded-full border border-gray-300" style={{ backgroundColor: sp.variant.color.hexValue }} />
                          )}
                          {sp.variant.color.name}
                        </span>}
                      </td>
                      <td data-label="Tamanho" className="px-4 py-2">{sp.variant.product.category.stockGroup==="SUPPLEMENT"?"—":sp.variant.size.name}</td>
                      <td data-label="Local" className="px-4 py-2">{sp.location.name}</td>

                      {/* Quantity */}
                      <td data-label="Físico" className="px-4 py-2 text-center">
                        {isEditing ? (
                          <input type="number" min={0} value={vals?.quantity ?? 0}
                            onChange={(e) => updateField(sp.id, "quantity", e.target.value)}
                            disabled={isSaving} className={INPUT_CELL} />
                        ) : (
                          <span className={sp.quantity <= sp.minStock ? "font-bold text-red-600" : ""}>{sp.quantity}</span>
                        )}
                      </td>

                      <td data-label="Reservado" className="px-4 py-2 text-center text-gray-500">{sp.reservedQty}</td>
                      <td data-label="Disponível" className="px-4 py-2 text-center font-semibold text-brand-700">{stockUnits(sp.quantity - sp.reservedQty,sp.variant.product.saleUnit)}</td>
                      {/* Min Stock */}
                      <td data-label="Mínimo" className="px-4 py-2 text-center">
                        {isEditing ? (
                          <input type="number" min={0} value={vals?.minStock ?? 0}
                            onChange={(e) => updateField(sp.id, "minStock", e.target.value)}
                            disabled={isSaving} className={INPUT_CELL} />
                        ) : (
                          sp.minStock
                        )}
                      </td>

                      {/* Safety Stock */}
                      <td data-label="Segurança" className="px-4 py-2 text-center">
                        {isEditing ? (
                          <input type="number" min={0} value={vals?.safetyStock ?? 0}
                            onChange={(e) => updateField(sp.id, "safetyStock", e.target.value)}
                            disabled={isSaving} className={INPUT_CELL} />
                        ) : (
                          sp.safetyStock
                        )}
                      </td>

                      {/* Max Stock */}
                      <td data-label="Máximo" className="px-4 py-2 text-center">
                        {isEditing ? (
                          <input type="number" min={0} value={vals?.maxStock ?? 0}
                            onChange={(e) => updateField(sp.id, "maxStock", e.target.value)}
                            disabled={isSaving} className={INPUT_CELL} />
                        ) : (
                          sp.maxStock
                        )}
                      </td>

                      {/* Status */}
                      <td data-label="Status" className="px-4 py-2 text-center">
                        {statusBadge(isEditing && vals ? { ...sp, ...vals } : sp)}
                      </td>

                      {/* Actions */}
                      <td data-label="Ações" className="px-4 py-2 text-center">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button onClick={() => saveRow(sp.id)} disabled={isSaving}
                              className="rounded p-1.5 text-green-600 hover:bg-green-100 disabled:opacity-50" title="Salvar">
                              {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                            </button>
                            <button onClick={() => cancelEditing(sp.id)} disabled={isSaving}
                              className="rounded p-1.5 text-gray-500 hover:bg-gray-200 disabled:opacity-50" title="Cancelar">
                              <X size={16} />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            {sp.variant.product.isActive && !sp.variant.product.simple && can(user.role,"inventory","write") && can(user.role,"catalog","write") &&
                              <button className="btn-secondary text-xs" onClick={()=>setEntry(sp)} aria-label={"Entrada por cor e tamanho de "+sp.variant.product.name}>Entrada por cor e tamanho</button>}
                            {can(user.role,"inventory","write")&&<Link className="rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50" aria-label={"Movimentar "+sp.variant.product.name+", "+sp.variant.color.name+", "+sp.variant.size.name+", em "+sp.location.name} href={{pathname:"/dashboard/estoque/movimentar",query:{variantId:sp.variant.id,locationId:sp.location.id}}}>Movimentar</Link>}
                            <button onClick={() => startEditing(sp)} className="rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-brand-600" title="Editar">
                              <Pencil size={16} />
                            </button>
                            <button
                              onClick={() => deleteProducts([sp.variant.product.id], `o produto "${sp.variant.product.name}"`)}
                              disabled={isDeleting}
                              className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                              title="Excluir produto"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        )}
                        {rowError && <p className="mt-1 text-xs text-red-600">{rowError}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {stock.totalPages > 1 && (
            <div className="border-t px-4 py-3">
              <Pagination page={stock.page} totalPages={stock.totalPages} onPageChange={setPage} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
