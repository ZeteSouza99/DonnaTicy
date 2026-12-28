"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useApiQuery } from "@/hooks/use-api-query";
import { stockUnits } from "@/lib/stock-filters";
import { ErrorMessage } from "@/components/ui/feedback";

export type GroupedProduct={id:string;name:string;unit:string;physical:number;reserved:number;available:number};
type Dimension={id:string;name:string};
type GridItem={sku:string;color:Dimension;size:Dimension;flavor:string|null;available:number;inactive:boolean};
type Grid={matrix:boolean;unit:string;items:GridItem[]};
function balance(cell:GridItem,unit:string){
  if(cell.inactive)return "Inativa";
  return cell.available>0?stockUnits(cell.available,unit):"0 · Esgotado";
}
function ProductGrid({product,locationId}:{product:GroupedProduct;locationId:string}){
  const query=useApiQuery<Grid>("/api/inventory/product-grid/"+encodeURIComponent(product.id)+"?"+new URLSearchParams({locationId}),"no-store");
  if(query.error)return <ErrorMessage message={query.error} onRetry={query.refresh}/>;
  if(query.loading || !query.data)return <p role="status">Carregando variações…</p>;
  const {items,matrix,unit}=query.data;
  const colors=new Map(items.map(v=>[v.color.id,v.color.name]));
  const sizes=new Map(items.map(v=>[v.size.id,v.size.name]));
  const cells=new Map(items.map(v=>[v.color.id+"|"+v.size.id,v]));
  return <div className="space-y-2 py-3">
    {matrix?<><table className="w-full text-center text-sm"><caption className="text-left font-medium">Grade completa · saldo disponível</caption>
      <thead><tr><th scope="col">Cor / tamanho</th>{[...sizes].map(([id,name])=><th key={id} scope="col" className="p-2">{name}</th>)}</tr></thead>
      <tbody>{[...colors].map(([id,name])=><tr key={id}><th scope="row">{name}</th>{[...sizes.keys()].map(size=>{
        const cell=cells.get(id+"|"+size);
        return <td key={size} className="border p-2">{cell?balance(cell,unit):<span aria-label="Combinação não cadastrada">—</span>}</td>;
      })}</tr>)}</tbody>
    </table><p className="text-xs text-gray-600">— combinação não cadastrada neste produto.</p></>:
      <ul className="space-y-1">{items.map(v=><li key={v.sku}>{v.flavor??v.sku} · {balance(v,unit)}</li>)}</ul>}
    <Link className="text-sm underline" href={"/dashboard/catalogo/"+product.id}>Abrir cadastro de {product.name}</Link>
  </div>;
}

export function GroupedStock({products,locationId}:{products:GroupedProduct[];locationId:string}){
  const [open,setOpen]=useState("");
  return <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full text-left text-sm">
    <thead><tr>{["Produto","Físico","Reservado","Disponível","Variações"].map(h=><th key={h} className="p-3" scope="col">{h}</th>)}</tr></thead>
    <tbody>{products.map(p=><Fragment key={p.id}><tr className="border-t">
      <th scope="row" className="p-3">{p.name}</th><td className="p-3">{stockUnits(p.physical,p.unit)}</td><td className="p-3">{stockUnits(p.reserved,p.unit)}</td>
      <td className="p-3 font-semibold">{stockUnits(p.available,p.unit)}</td><td className="p-3"><button aria-expanded={open===p.id} className="btn-secondary" onClick={()=>setOpen(open===p.id?"":p.id)}>{open===p.id?"Fechar":"Ver grade"}</button></td>
    </tr>{open===p.id&&<tr><td colSpan={5} className="px-3"><ProductGrid product={p} locationId={locationId}/></td></tr>}</Fragment>)}</tbody>
  </table></div>;
}
