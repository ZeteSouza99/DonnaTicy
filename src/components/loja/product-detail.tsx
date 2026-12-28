"use client";

import Link from "next/link";
import { useState } from "react";
import { formatBRL } from "@/lib/format";
import { MAX_BAG_ITEMS, MAX_UNITS_PER_ITEM } from "@/lib/online-store";
import type { StoreProduct } from "@/services/online-catalog-service";
import { addToBag, useBag } from "./bag";
import { ProductPhoto } from "./product-photo";

const LOW_STOCK = 2;

export function ProductDetail({ product, deliveryFee }: { product: StoreProduct; deliveryFee: number }): React.JSX.Element {
  const bag = useBag();
  const [colorId, setColorId] = useState(
    product.colors.find((color) => color.id === product.photos[0].colorId)?.id ?? product.colors[0]?.id ?? null);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [photoId, setPhotoId] = useState(product.photos[0].id);
  const [missingSize, setMissingSize] = useState(false);
  const [added, setAdded] = useState(false);
  const [bagFull, setBagFull] = useState(false);

  const sizes = product.variants.filter((variant) => variant.colorId === colorId);
  // Uma única opção (tamanho único) já vem escolhida.
  const only = sizes.length === 1 && sizes[0].available > 0 ? sizes[0] : undefined;
  const chosen = sizes.find((variant) => variant.id === variantId) ?? only;
  const color = product.colors.find((option) => option.id === colorId);
  const photo = product.photos.find((option) => option.id === photoId) ?? product.photos[0];
  const inBag = bag.find((item) => item.variantId === chosen?.id)?.quantity ?? 0;
  const max = Math.min(chosen?.available ?? 0, MAX_UNITS_PER_ITEM);
  const full = chosen !== undefined && inBag >= max;

  function chooseColor(id: string): void {
    setColorId(id);
    setAdded(false);
    const size = product.variants.find((variant) => variant.id === variantId)?.sizeId;
    const same = product.variants.find((variant) => variant.colorId === id && variant.sizeId === size && variant.available > 0);
    setVariantId(same?.id ?? null);
    const match = product.photos.find((option) => option.colorId === id);
    if (match) setPhotoId(match.id);
  }

  function add(): void {
    if (!chosen) { setMissingSize(true); return; }
    const fits = addToBag(chosen.id, max);
    setAdded(fits);
    setBagFull(!fits);
  }

  return (
    <article className="loja-peca-corpo">
      <div className="loja-galeria">
        <div className="loja-galeria-principal">
          <ProductPhoto key={photo.id} id={photo.id} alt={`${product.name}${color && photo.colorId === color.id ? `, cor ${color.name}` : ""}`} sizes="(min-width: 900px) 54vw, 100vw" priority />
        </div>
        {photo.credit && <p className="loja-credito">{photo.credit}</p>}
        {product.photos.length > 1 && (
          <div className="loja-galeria-tiras">
            {product.photos.map((option, index) => (
              <button key={option.id} type="button" aria-label={`Ver foto ${index + 1}`} aria-pressed={option.id === photo.id} onClick={() => setPhotoId(option.id)}>
                <ProductPhoto id={option.id} alt="" sizes="90px" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="loja-peca-compra">
        <h1>{product.name}</h1>
        <p className="loja-preco">{formatBRL(chosen?.price ?? product.price)}</p>

        {product.available <= 0 ? <p className="loja-alerta">Esta peça esgotou. Veja as outras que estão na loja.</p> : <>
          <fieldset className="loja-cores">
            <legend>Cor: <strong>{color?.name}</strong></legend>
            {product.colors.map((option) => (
              <button key={option.id} type="button" aria-label={option.name} aria-pressed={option.id === colorId} onClick={() => chooseColor(option.id)}>
                <i style={{ backgroundColor: option.hex }} />
              </button>
            ))}
          </fieldset>
          <fieldset className="loja-tamanhos" aria-describedby={missingSize && !chosen ? "falta-tamanho" : undefined}>
            <legend>Tamanho</legend>
            {sizes.map((option) => (
              <button key={option.id} type="button" disabled={option.available <= 0} aria-pressed={option.id === chosen?.id}
                aria-label={option.available <= 0 ? `${option.size}, esgotado` : option.size}
                onClick={() => { setVariantId(option.id); setMissingSize(false); setAdded(false); }}>
                {option.size === "único" ? "Único" : option.size}
              </button>
            ))}
          </fieldset>
          {missingSize && !chosen && <p id="falta-tamanho" role="alert" className="loja-erro">Escolha o tamanho.</p>}
          {chosen && chosen.available <= LOW_STOCK && (
            <p className="loja-poucas">{chosen.available === 1 ? "Só tem 1 nesse tamanho e cor." : `Só tem ${chosen.available} nesse tamanho e cor.`}</p>
          )}
          <button type="button" className="loja-botao loja-botao-largo" onClick={add} disabled={full}>
            {full ? "Já está na sacola" : "Colocar na sacola"}
          </button>
          {bagFull && <p role="alert" className="loja-erro">Sua sacola chegou a {MAX_BAG_ITEMS} peças diferentes. Feche este pedido antes de escolher mais.</p>}
          <p className="loja-adicionada" role="status">
            {(added || full) && <><span>Está na sua sacola.</span> <Link href="/loja/sacola">Fechar pedido</Link></>}
          </p>
        </>}

        <dl className="loja-condicoes">
          <div><dt>Entrega</dt><dd>{formatBRL(deliveryFee)} para qualquer bairro de Manaus</dd></div>
          <div><dt>Pagamento</dt><dd>Pix</dd></div>
          <div><dt>Devolução</dt><dd>Até 7 dias depois de receber</dd></div>
        </dl>
        {product.description && <p className="loja-descricao">{product.description}</p>}
      </div>
    </article>
  );
}
