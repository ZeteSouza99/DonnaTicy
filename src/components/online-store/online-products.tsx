"use client";

import { useState } from "react";
import { ErrorMessage } from "@/components/ui/feedback";
import { Pagination } from "@/components/ui/pagination";
import { useApiQuery } from "@/hooks/use-api-query";
import { useDebounce } from "@/hooks/use-debounce";
import { clientFetch } from "@/lib/client-fetch";
import { formatBRL } from "@/lib/format";
import { photoUrl } from "@/lib/online-store";
import { shrinkPhoto } from "./shrink-photo";

interface OnlineProduct {
  id: string;
  code: string;
  name: string;
  basePrice: number;
  onlineVisible: boolean;
  onlineDescription: string | null;
  category: { name: string };
  photos: { id: string; colorId: string | null }[];
  colors: { id: string; name: string }[];
  available: number;
}

function ProductRow({ product, onChanged }: { product: OnlineProduct; onChanged: () => void }): React.JSX.Element {
  const [colorId, setColorId] = useState("");
  const [description, setDescription] = useState(product.onlineDescription ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(label: string, action: () => Promise<unknown>): Promise<void> {
    setBusy(label);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível salvar.");
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  const patch = (body: Partial<OnlineProduct>) => clientFetch(`/api/online-store/products/${product.id}`, { method: "PATCH", body });

  async function upload(files: File[]): Promise<void> {
    for (const file of files) {
      const response = await fetch(`/api/online-store/products/${product.id}/photos${colorId ? `?colorId=${colorId}` : ""}`, {
        method: "POST", headers: { "Content-Type": "image/jpeg" }, body: await shrinkPhoto(file),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error?.message ?? "A foto não foi enviada.");
    }
  }

  const colorName = (id: string | null): string => product.colors.find((color) => color.id === id)?.name ?? "Todas as cores";

  return (
    <li className="py-3">
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center gap-3">
          <span className="h-16 w-13 shrink-0 overflow-hidden rounded-lg bg-gray-100">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {product.photos[0] && <img src={photoUrl(product.photos[0].id, "p")} alt="" className="h-full w-full object-cover" loading="lazy" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-gray-900">{product.name}</span>
            <span className="block text-sm text-gray-500">{product.category.name} · {formatBRL(Number(product.basePrice))} · {product.available} disponíveis · {product.photos.length === 1 ? "1 foto" : `${product.photos.length} fotos`}</span>
          </span>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${product.onlineVisible ? "bg-brand-100 text-brand-800" : "bg-gray-100 text-gray-600"}`}>{product.onlineVisible ? "Na loja" : "Fora da loja"}</span>
        </summary>
        <div className="mt-4 space-y-4 rounded-xl border border-gray-200 p-4">
          {product.photos.length > 0 && (
            <ul className="flex flex-wrap gap-3">
              {product.photos.map((photo) => (
                <li key={photo.id} className="w-28 text-xs text-gray-600">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoUrl(photo.id, "p")} alt={`${product.name}, ${colorName(photo.colorId)}`} className="aspect-[4/5] w-full rounded-lg object-cover" loading="lazy" />
                  <span className="mt-1 block truncate">{colorName(photo.colorId)}</span>
                  <button type="button" className="min-h-9 text-red-700 underline" disabled={busy !== null}
                    onClick={() => { if (window.confirm("Apagar esta foto?")) void run("foto", () => clientFetch(`/api/online-store/photos/${photo.id}`, { method: "DELETE" })); }}>Apagar</button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <label><span className="field-label">Cor que aparece na foto</span>
              <select className="field-input" value={colorId} onChange={(event) => setColorId(event.target.value)}>
                <option value="">Todas as cores</option>
                {product.colors.map((color) => <option key={color.id} value={color.id}>{color.name}</option>)}
              </select></label>
            <label className="btn-secondary cursor-pointer">
              {busy === "envio" ? "Enviando fotos…" : "Enviar fotos"}
              <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" multiple disabled={busy !== null}
                onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ""; if (files.length) void run("envio", () => upload(files)); }} />
            </label>
          </div>
          <label className="block"><span className="field-label">Descrição para a cliente</span>
            <textarea className="field-input" rows={3} maxLength={1000} placeholder="Tecido, caimento, medidas" value={description} onChange={(event) => setDescription(event.target.value)} /></label>
          {error && <ErrorMessage message={error} />}
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn-secondary" disabled={busy !== null || description === (product.onlineDescription ?? "")} onClick={() => void run("texto", () => patch({ onlineDescription: description }))}>Salvar descrição</button>
            <button type="button" className={product.onlineVisible ? "btn-secondary" : "btn-primary"} disabled={busy !== null || (!product.onlineVisible && product.photos.length === 0)}
              onClick={() => void run("publicar", () => patch({ onlineVisible: !product.onlineVisible }))}>{product.onlineVisible ? "Tirar da loja" : "Publicar na loja"}</button>
            {!product.onlineVisible && product.photos.length === 0 && <span className="self-center text-sm text-gray-500">Envie uma foto para publicar.</span>}
          </div>
        </div>
      </details>
    </li>
  );
}

export function OnlineProducts(): React.JSX.Element {
  const [search, setSearch] = useState("");
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [page, setPage] = useState(1);
  const term = useDebounce(search, 300);
  const query = new URLSearchParams({ page: String(page), limit: "20", ...(term && { search: term }), ...(onlyOnline && { online: "true" }) });
  const products = useApiQuery<{ data: OnlineProduct[]; total: number; totalPages: number }>(`/api/online-store/products?${query}`);

  return (
    <section className="panel space-y-4" aria-labelledby="pecas-titulo">
      <h2 id="pecas-titulo" className="panel-title">Peças</h2>
      <div className="flex flex-wrap items-center gap-4">
        <input className="field-input max-w-sm" type="search" aria-label="Buscar peça" placeholder="Buscar por nome ou código" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyOnline} onChange={(event) => { setOnlyOnline(event.target.checked); setPage(1); }} />Só as que estão na loja</label>
      </div>
      {products.error && <ErrorMessage message={products.error} onRetry={products.refresh} />}
      {!products.data && !products.error && <p role="status">Carregando peças…</p>}
      {products.data && (products.data.data.length === 0
        ? <p className="text-sm text-gray-600">Nenhuma peça encontrada.</p>
        : <ul className="divide-y divide-gray-200">{products.data.data.map((product) => <ProductRow key={product.id} product={product} onChanged={products.refresh} />)}</ul>)}
      {products.data && products.data.totalPages > 1 && <Pagination page={page} totalPages={products.data.totalPages} onPageChange={setPage} />}
    </section>
  );
}
