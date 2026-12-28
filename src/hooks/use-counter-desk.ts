"use client";
import { useEffect, useState } from "react";
import { z } from "zod";
import type { CartItem } from "./use-stored-cart";

const address = {
  street: "",
  number: "",
  district: "",
  city: "",
  state: "",
  zipCode: "",
  complement: "",
};
export type DeliveryAddress = typeof address;
const blank = () => ({
  items: [] as CartItem[],
  customerId: "",
  discountAmount: "0",
  discountPercent: "0",
  discountMode: "AMOUNT" as "AMOUNT" | "PERCENT",
  delivery: false,
  address: { ...address },
  freight: "0",
  recipient: "",
  credit: null as Credit | null,
});
type Credit = {
  id: string;
  code: string;
  customerId: string;
  remainingAmount: number | string;
};
type Desk = ReturnType<typeof blank>;
type Ticket = { id: string; label: string; desk: Desk };
type State = { active: Desk; held: Ticket[] };
const item = z.object({
  variantId: z.string(),
  sku: z.string(),
  productName: z.string(),
  colorName: z.string(),
  sizeName: z.string(),
  colorHex: z.string().nullish(),
  unitPrice: z.number().nonnegative(),
  quantity: z.number().int().positive(),
  available: z.number(),
});
const desk = z.object({
  credit: z
    .object({
      id: z.string(),
      code: z.string(),
      customerId: z.string(),
      remainingAmount: z.union([z.number(), z.string()]),
    })
    .nullable()
    .default(null),
  items: z.array(item),
  customerId: z.string(),
  discountAmount: z.string(),
  discountPercent: z.string(),
  discountMode: z.enum(["AMOUNT", "PERCENT"]),
  delivery: z.boolean(),
  freight: z.string(),
  recipient: z.string(),
  address: z.object({
    street: z.string(),
    number: z.string(),
    district: z.string(),
    city: z.string(),
    state: z.string(),
    zipCode: z.string(),
    complement: z.string(),
  }),
});
const stored = z.object({
  active: desk,
  held: z.array(z.object({ id: z.string(), label: z.string(), desk })),
});
export function useCounterDesk(userId: string) {
  const key = "donnaticy.desk." + userId;
  const [data, set] = useState<State>({ active: blank(), held: [] }),
    [ready, setReady] = useState(false),
    [restored, setRestored] = useState(false);
  useEffect(() => {
    let state: State = { active: blank(), held: [] };
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) state = stored.parse(JSON.parse(raw));
      else {
        const old = JSON.parse(
          sessionStorage.getItem("donnaticy.cart." + userId) ?? "null",
        );
        if (old && Date.now() - old.savedAt < 86400000)
          state.active.items = z.array(item).parse(old.items);
      }
    } catch {}
    // Restore this tab’s persisted workspace only after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    set(state);
    setRestored(!!state.active.items.length);
    setReady(true);
  }, [key, userId]);
  useEffect(() => {
    if (ready) {
      try {
        sessionStorage.setItem(key, JSON.stringify(data));
        sessionStorage.removeItem("donnaticy.cart." + userId);
      } catch {}
    }
  }, [key, userId, data, ready]);
  function field<K extends keyof Desk>(
    name: K,
    value: Desk[K] | ((old: Desk[K]) => Desk[K]),
  ) {
    set((prev) => ({
      ...prev,
      active: {
        ...prev.active,
        [name]:
          typeof value === "function"
            ? (value as (v: Desk[K]) => Desk[K])(prev.active[name])
            : value,
      },
    }));
  }
  function persist(next: State) {
    sessionStorage.setItem(key, JSON.stringify(next));
    set(next);
  }
  function hold(label: string) {
    if (data.active.items.length)
      persist({
        active: blank(),
        held: [
          ...data.held,
          { id: crypto.randomUUID(), label, desk: data.active },
        ],
      });
  }
  function resume(id: string, items: CartItem[], credit: Credit | null) {
    const ticket = data.held.find((x) => x.id === id);
    if (!ticket || data.active.items.length)
      throw new Error("Guarde o atendimento atual antes de retomar.");
    persist({
      active: { ...ticket.desk, items, credit },
      held: data.held.filter((x) => x.id !== id),
    });
  }
  return {
    active: data.active,
    held: data.held,
    ready,
    restored,
    field,
    hold,
    resume,
    clear: () => set((prev) => ({ ...prev, active: blank() })),
  };
}
