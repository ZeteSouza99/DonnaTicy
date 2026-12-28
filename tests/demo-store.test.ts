import { beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Qualquer acesso ao banco durante a demonstração derruba o teste.
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: () => { throw new Error("A demonstração acessou o banco."); } }) }));
vi.mock("next/cache", () => ({ revalidateTag: () => undefined, unstable_cache: <T>(load: T) => load }));

const input = {
  name: "Teste", phone: "92999990001", expectedTotal: 0,
  address: { zipCode: "69057-000", street: "Rua de Teste", number: "1", district: "Centro" },
};

describe("demonstração publicada", () => {
  let demo: typeof import("@/services/demo-store");
  beforeAll(async () => {
    vi.stubEnv("STORE_DEMO", "true");
    demo = await import("@/services/demo-store");
  });

  it("vai da compra à entrega sem tocar no banco nem gerar um Pix pagável", async () => {
    const { POST: buy } = await import("@/app/api/loja/pedidos/route");
    const { POST: pay } = await import("@/app/api/loja/pedidos/[token]/pix/route");
    const { GET: bag } = await import("@/app/api/loja/sacola/route");
    const variant = demo.demoProducts[0].variants.find((option) => option.available > 0)!;
    const quote = await (await bag(new NextRequest(`http://localhost/api/loja/sacola?v=${variant.id}`))).json();
    expect(quote).toMatchObject({ deliveryFee: 30, items: [{ variantId: variant.id }] });

    const response = await buy(new NextRequest("http://localhost/api/loja/pedidos", {
      method: "POST", body: JSON.stringify({ ...input, items: [{ variantId: variant.id, quantity: 1 }] }),
    }));
    expect(response.status, await response.clone().text()).toBe(201);
    const { token } = await response.json();
    const placed = response.cookies.get(demo.DEMO_COOKIE)!.value;
    expect(demo.getDemoOrder(placed, token)?.pix?.payload).not.toContain("br.gov.bcb.pix");
    expect(demo.getDemoOrder(placed, "outro-pedido")).toBeNull();

    const reported = await pay(new NextRequest(`http://localhost/api/loja/pedidos/${token}/pix`, {
      method: "POST", headers: { Cookie: `${demo.DEMO_COOKIE}=${encodeURIComponent(placed)}` },
    }), { params: Promise.resolve({ token }) });
    expect(reported.status).toBe(204);
    const cookie = reported.cookies.get(demo.DEMO_COOKIE)!.value;
    const after = (seconds: number) => demo.getDemoOrder(cookie, token, Date.now() + seconds * 1000)?.status;
    expect([0, 30, 60, 90, 120].map(after)).toEqual(["PENDING_PAYMENT", "PAID", "PICKING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  });
  it("recusa quantidade acima do saldo de exemplo", () => {
    const soldOut = demo.demoProducts.flatMap((product) => product.variants).find((variant) => variant.available === 0)!;
    expect(() => demo.placeDemoOrder({ ...input, items: [{ variantId: soldOut.id, quantity: 1 }] })).toThrow(/saiu da loja/);
  });
});
