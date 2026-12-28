"use client";

import { useSyncExternalStore } from "react";
import { z } from "zod";

const bagSchema = z.array(z.object({
  variantId: z.string(), quantity: z.number().int().positive(),
})).max(20);
export type BagItem = z.infer<typeof bagSchema>[number];

const KEY = "donnaticy.sacola";
const EVENT = "donnaticy:sacola";
const EMPTY: BagItem[] = [];
let cache: { raw: string | null; items: BagItem[] } = { raw: null, items: EMPTY };

function read(): BagItem[] {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { return EMPTY; }
  if (raw === cache.raw) return cache.items;
  let items = EMPTY;
  try { items = raw ? bagSchema.parse(JSON.parse(raw)) : EMPTY; } catch { /* conteúdo antigo ou corrompido: sacola vazia */ }
  cache = { raw, items };
  return items;
}

function subscribe(callback: () => void): () => void {
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

export function saveBag(items: BagItem[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* navegação privada sem armazenamento */ }
  window.dispatchEvent(new Event(EVENT));
}

export function addToBag(variantId: string, max: number): void {
  const items = read();
  const current = items.find((item) => item.variantId === variantId);
  saveBag(current
    ? items.map((item) => item === current ? { ...item, quantity: Math.min(item.quantity + 1, max) } : item)
    : [...items, { variantId, quantity: 1 }]);
}

export function useBag(): BagItem[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}
