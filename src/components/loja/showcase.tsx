"use client";

import Link from "next/link";
import { useState } from "react";
import { formatBRL } from "@/lib/format";
import { productPath } from "@/lib/online-store";
import type { StoreProduct } from "@/services/online-catalog-service";
import { ProductPhoto } from "./product-photo";

const SIZES = ["P", "M", "G", "GG"];

/** "P/M" veste P e M; peça de tamanho único serve em qualquer filtro. */
function fits(size: string, wanted: string): boolean {
  const label = size.toUpperCase();
  return label.includes("ÚNICO") || label.split("/").some((part) => part.trim() === wanted);
}

export function Showcase({ products }: { products: StoreProduct[] }): React.JSX.Element {
  const [category, setCategory] = useState<string | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const categories = [...new Map(products.map((product) => [product.category.slug, product.category.name]))]
    .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  const visible = products
    .filter((product) => (!category || product.category.slug === category) &&
      (!size || product.variants.some((variant) => variant.available > 0 && fits(variant.size, size))))
    .sort((a, b) => Number(b.available > 0) - Number(a.available > 0));
  const filtered = category !== null || size !== null;

  return (
    <section className="loja-vitrine" id="pecas" aria-labelledby="pecas-titulo">
      <div className="loja-vitrine-topo">
        <h2 id="pecas-titulo">Peças na loja agora</h2>
        <div className="loja-filtros">
          <fieldset>
            <legend>Seu tamanho</legend>
            {SIZES.map((option) => (
              <button key={option} type="button" aria-pressed={size === option} onClick={() => setSize(size === option ? null : option)}>{option}</button>
            ))}
          </fieldset>
          <fieldset>
            <legend>Tipo de peça</legend>
            {categories.map(([slug, name]) => (
              <button key={slug} type="button" aria-pressed={category === slug} onClick={() => setCategory(category === slug ? null : slug)}>{name}</button>
            ))}
          </fieldset>
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="loja-vazio" role="status">
          {products.length === 0 ? "As primeiras peças chegam em breve." : "Nada com esses filtros agora."}
          {filtered && <button type="button" onClick={() => { setCategory(null); setSize(null); }}>Ver todas as peças</button>}
        </p>
      ) : (
        <ul className={filtered ? "loja-grade" : "loja-grade loja-grade-destaque"}>
          {visible.map((product, index) => (
            <li key={product.id}>
              <Link href={productPath(product.code)} className="loja-cartao">
                <span className="loja-cartao-foto">
                  <ProductPhoto id={product.photos[0].id} alt="" priority={index < 2}
                    sizes={!filtered && index === 0 ? "(min-width: 1000px) 46vw, 100vw" : "(min-width: 1000px) 23vw, 50vw"} />
                  {product.available <= 0 && <span className="loja-selo">Esgotada</span>}
                </span>
                <span className="loja-cartao-nome">{product.name}</span>
                <span className="loja-cartao-preco">{formatBRL(product.price)}</span>
                {product.colors.length > 0 && (
                  <span className="loja-cartao-cores">
                    {product.colors.slice(0, 6).map((color) => <i key={color.id} style={{ backgroundColor: color.hex }} />)}
                    <span>{product.colors.length === 1 ? "1 cor" : `${product.colors.length} cores`}</span>
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
