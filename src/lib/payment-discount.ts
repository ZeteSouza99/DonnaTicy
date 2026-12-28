import { toCents } from "./money";

export type DiscountUnit = "PERCENT" | "BRL";

/** Arredonda o desconto uma vez, sobre o recebimento escolhido. */
export function paymentDiscountCents(base: number, unit: DiscountUnit, value: number): number {
  const scaled = toCents(value);
  if (unit === "BRL") return scaled;
  return Number((BigInt(base) * BigInt(scaled) + BigInt(5000)) / BigInt(10000));
}
