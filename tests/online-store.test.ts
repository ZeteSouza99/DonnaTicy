import { describe, expect, it } from "vitest";
import { displayName, isManausZip, isPixKey, onlineOrderSchema, onlineStoreSettingsSchema } from "@/lib/online-store";

const order = {
  name: "Marina Souza", phone: "(92) 99999-0001", items: [{ variantId: "v1", quantity: 1 }], expectedTotal: 130,
  address: { zipCode: "69057-000", street: "Rua de Teste", number: "10", district: "Adrianópolis" },
};

describe("regras da loja online", () => {
  it("recusa como chave Pix um celular sem +55, que o banco leria como CPF", () => {
    expect(isPixKey("92999990001")).toBe(false);
    expect(["+5592999990001", "52998224725", "loja@example.com", "12345678000195"].every(isPixKey)).toBe(true);
  });
  it("não abre a loja sem ter para onde ir o Pix", () => {
    expect(onlineStoreSettingsSchema.safeParse({ enabled: true }).success).toBe(false);
    expect(onlineStoreSettingsSchema.parse({})).toMatchObject({ enabled: false, deliveryFee: 30 });
  });
  it("aceita só CEP de Manaus", () => {
    expect(["69000-000", "69099999"].every(isManausZip)).toBe(true);
    expect(["69100-000", "68999-999", "01310-100"].some(isManausZip)).toBe(false);
  });
  it("normaliza o celular e recusa a mesma peça em duas linhas", () => {
    expect(onlineOrderSchema.parse(order).phone).toBe("92999990001");
    expect(onlineOrderSchema.parse({ ...order, phone: "+55 92 99999-0001" }).phone).toBe("92999990001");
    expect(onlineOrderSchema.safeParse({ ...order, items: [...order.items, ...order.items] }).success).toBe(false);
  });
  it("transforma o nome do cadastro em texto de vitrine", () => {
    expect(displayName("CASACO MANGA C/ BOLSO")).toBe("Casaco Manga com Bolso");
    expect(displayName("SHORT-SAIA  PLISSADA")).toBe("Short-Saia Plissada");
  });
});
