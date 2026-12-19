import { describe, expect, it } from "vitest";
import { calculateCouponDiscount } from "@/lib/order-totals";

describe("calculateCouponDiscount", () => {
  it("converte percentual em reais", () => {
    expect(calculateCouponDiscount(200, "PERCENT", 10)).toBe(20);
  });

  it("aplica valor fixo direto", () => {
    expect(calculateCouponDiscount(200, "AMOUNT", 35.5)).toBe(35.5);
  });

  it("arredonda em centavos", () => {
    const discountAmount = calculateCouponDiscount(99.99, "PERCENT", 13);
    expect(discountAmount).toBe(13);
    expect(99.99 - discountAmount).toBeCloseTo(86.99);
  });

  it("nunca deixa o desconto passar do total do carrinho", () => {
    expect(calculateCouponDiscount(100, "AMOUNT", 500)).toBe(100);
    expect(calculateCouponDiscount(100, "PERCENT", 150)).toBe(100);
  });

  it("ignora desconto negativo", () => {
    expect(calculateCouponDiscount(100, "AMOUNT", -50)).toBe(0);
  });

  it("nunca gera total negativo", () => {
    const discount = calculateCouponDiscount(49.9, "AMOUNT", 1000);
    expect(49.9 - discount).toBeGreaterThanOrEqual(0);
  });
});
