import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { NextRequest } from "next/server";

// O cache do Next só existe dentro do servidor; aqui cada consulta vai ao banco.
vi.mock("next/cache", () => ({ revalidateTag: () => undefined, unstable_cache: <T>(load: T) => load }));

import { prisma } from "@/lib/db";
import { createFixture, params, request, resetDatabase } from "./fixtures";
import { POST as checkout } from "@/app/api/loja/pedidos/route";
import { POST as reportPix } from "@/app/api/loja/pedidos/[token]/pix/route";
import { POST as nextJob } from "@/app/api/print-agent/next/route";
import { POST as finishJob } from "@/app/api/print-agent/[id]/route";
import { PATCH as changeStatus } from "@/app/api/orders/[id]/route";
import { PATCH as publish } from "@/app/api/online-store/products/[id]/route";
import { POST as uploadPhoto } from "@/app/api/online-store/products/[id]/photos/route";
import { expireOnlineOrders, expirePendingOrders } from "@/services/maintenance-service";
import { getStoreProducts, saveOnlineStoreSettings } from "@/services/online-catalog-service";
import { getOnlineOrder } from "@/services/online-order-service";
import { onlineStoreSettingsSchema } from "@/lib/online-store";
import { printAgentToken } from "@/services/print-queue-service";

let fixture: Awaited<ReturnType<typeof createFixture>>;
beforeEach(async () => {
  await resetDatabase();
  fixture = await createFixture();
  await saveOnlineStoreSettings(prisma, onlineStoreSettingsSchema.parse({ enabled: true, pixKey: "loja@example.com", pixName: "DONNA TICY" }));
  await prisma.product.update({
    where: { id: fixture.product.id },
    data: { onlineVisible: true, photos: { create: { large: new Uint8Array([1]), small: new Uint8Array([1]) } } },
  });
});
afterAll(() => prisma.$disconnect());

function orderInput(quantity = 1) {
  return {
    name: "Marina Souza", phone: "92 99999-0001", items: [{ variantId: fixture.variant.id, quantity }], expectedTotal: 100 * quantity + 30,
    address: { zipCode: "69057-000", street: "Rua de Teste", number: "10", district: "Adrianópolis" },
  };
}
function buy(body: unknown = orderInput(), key: string = randomUUID()): Promise<Response> {
  return checkout(new NextRequest("http://localhost/api/loja/pedidos", {
    method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(body),
  }));
}
async function bought(): Promise<{ token: string; order: Awaited<ReturnType<typeof prisma.order.findFirstOrThrow>> }> {
  const response = await buy();
  expect(response.status, await response.clone().text()).toBe(201);
  const { token } = await response.json() as { token: string };
  return { token, order: await prisma.order.findUniqueOrThrow({ where: { publicToken: token } }) };
}
const paid = (token: string) => reportPix(new NextRequest(`http://localhost/api/loja/pedidos/${token}/pix`, { method: "POST" }), { params: Promise.resolve({ token }) });
const agent = (path: string, body: unknown = {}, token = printAgentToken()) => new NextRequest(`http://localhost/api/print-agent/${path}`, {
  method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
});
const claim = async () => (await (await nextJob(agent("next"))).json()).job;
const stock = () => prisma.stockPosition.findFirstOrThrow({ where: { variantId: fixture.variant.id } });

describe("pedido da loja online", () => {
  it("reserva a peça e cobra entrega sem caixa aberto nem vendedora", async () => {
    await prisma.cashOpening.deleteMany();
    const { order } = await bought();
    expect(order).toMatchObject({ channel: "ECOMMERCE", status: "PENDING_PAYMENT", sellerId: null, cashOpeningId: null });
    expect([Number(order.subtotal), Number(order.shippingCost), Number(order.total)]).toEqual([100, 30, 130]);
    expect(await stock()).toMatchObject({ quantity: 10, reservedQty: 1 });
    expect(await prisma.auditLog.count({ where: { entity: "Order", entityId: order.id, userId: null } })).toBe(1);
  });
  it("reenvio do mesmo pedido devolve o mesmo link", async () => {
    const key = randomUUID();
    const [first, second] = await Promise.all([buy(orderInput(), key), buy(orderInput(), key)]);
    expect((await first.json()).token).toBe((await second.json()).token);
    expect((await stock()).reservedQty).toBe(1);
  });
  it("não vende além do saldo, peça fora da loja nem preço desatualizado", async () => {
    await prisma.stockPosition.updateMany({ data: { quantity: 1 } });
    const responses = await Promise.all([buy(), buy({ ...orderInput(), phone: "92999990002" })]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect((await buy({ ...orderInput(), expectedTotal: 31 })).status).toBe(409);
    await prisma.product.updateMany({ data: { onlineVisible: false } });
    expect((await buy()).status).toBe(409);
    expect((await stock()).reservedQty).toBe(1);
  });
  it("usa o cadastro existente do celular sem alterá-lo nem mostrá-lo", async () => {
    await prisma.customer.create({ data: { code: "CLI-OLD", fullName: "Nome Cadastrado", phone: "92999990001", email: "privado@example.com" } });
    const { token } = await bought();
    expect(await prisma.customer.findUniqueOrThrow({ where: { phone: "92999990001" } })).toMatchObject({ fullName: "Nome Cadastrado", totalOrders: 1 });
    expect(JSON.stringify(await getOnlineOrder(token))).not.toMatch(/Nome Cadastrado|privado@/);
  });
  it("limita pedidos sem pagamento por celular e respeita a loja fechada", async () => {
    for (let i = 0; i < 3; i++) await bought();
    expect((await buy()).status).toBe(409);
    await saveOnlineStoreSettings(prisma, onlineStoreSettingsSchema.parse({}));
    expect((await buy({ ...orderInput(), phone: "92999990003" })).status).toBe(409);
  });
  it("vencido o prazo, libera a peça; com Pix avisado, espera a conferência", async () => {
    const forgotten = await bought();
    const reported = await bought();
    expect((await paid(reported.token)).status).toBe(204);
    const later = new Date(Date.now() + 72 * 3_600_000);
    expect(await expireOnlineOrders(later)).toBe(1);
    expect(await expirePendingOrders(later)).toBe(0);
    expect((await stock()).reservedQty).toBe(1);
    expect((await paid(forgotten.token)).status).toBe(409);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: reported.order.id } })).status).toBe("PENDING_PAYMENT");
  });
  it("segue do Pix conferido à entrega, baixando o estoque uma vez", async () => {
    const { token, order } = await bought();
    await paid(token);
    for (const status of ["PAID", "PICKING", "OUT_FOR_DELIVERY", "DELIVERED"]) {
      const response = await changeStatus(request("PATCH", `/api/orders/${order.id}`, fixture.token, { status }), params(order.id));
      expect(response.status, status).toBe(200);
    }
    expect(await stock()).toMatchObject({ quantity: 9, reservedQty: 0 });
    expect(await prisma.financialEntry.findFirstOrThrow({ where: { orderId: order.id } })).toMatchObject({ status: "PAID", paymentMethod: "PIX" });
  });
});

describe("fila da impressora", () => {
  it("exige a credencial da impressora", async () => {
    expect((await nextJob(agent("next", {}, "0".repeat(64)))).status).toBe(401);
    expect((await finishJob(agent("x", { ok: true }, fixture.token), params("x"))).status).toBe(401);
  });
  it("entrega a ficha uma vez, depois do aviso do Pix, e a encerra quando sai no papel", async () => {
    const { token, order } = await bought();
    expect(await claim()).toBeNull();
    await Promise.all([paid(token), paid(token)]);
    const job = await claim();
    expect(job.ticket).toMatchObject({ code: order.code, paid: false, repeated: false, recipient: "Marina Souza", total: 130, items: [{ size: "M", color: "Preto", quantity: 1 }] });
    expect(job.ticket.url).toBe(`http://localhost/dashboard/vendas/${order.id}`);
    expect(await claim()).toBeNull();
    expect((await finishJob(agent(job.id, { ok: true }), params(job.id))).status).toBe(204);
    await prisma.printJob.updateMany({ data: { sentAt: new Date(0) } });
    expect(await claim()).toBeNull();
  });
  it("repete a ficha não confirmada e descarta a de pedido cancelado", async () => {
    const { token, order } = await bought();
    await paid(token);
    const job = await claim();
    await finishJob(agent(job.id, { ok: false, error: "sem papel" }), params(job.id));
    await prisma.printJob.updateMany({ data: { sentAt: new Date(0) } });
    expect(await claim()).toMatchObject({ id: job.id, ticket: { repeated: true } });
    await changeStatus(request("PATCH", `/api/orders/${order.id}`, fixture.token, { status: "CANCELLED", cancelReason: "Pix não caiu" }), params(order.id));
    await prisma.printJob.updateMany({ data: { sentAt: new Date(0) } });
    expect(await claim()).toBeNull();
  });
  it("Pix confirmado sem aviso da cliente também gera a ficha", async () => {
    const { order } = await bought();
    await changeStatus(request("PATCH", `/api/orders/${order.id}`, fixture.token, { status: "PAID" }), params(order.id));
    expect((await claim()).ticket.paid).toBe(true);
  });
});

describe("vitrine", () => {
  it("publica só com foto e guarda a imagem recortada, sem os dados do celular", async () => {
    await prisma.productPhoto.deleteMany();
    await prisma.product.updateMany({ data: { onlineVisible: false } });
    const show = () => publish(request("PATCH", `/api/online-store/products/${fixture.product.id}`, fixture.token, { onlineVisible: true }), params(fixture.product.id));
    expect((await show()).status).toBe(400);
    const send = (body: Uint8Array<ArrayBuffer>) => uploadPhoto(new NextRequest(`http://localhost/api/online-store/products/${fixture.product.id}/photos`, {
      method: "POST", headers: { Cookie: `session=${fixture.token}` }, body,
    }), params(fixture.product.id));
    expect((await send(new Uint8Array([1, 2, 3]))).status).toBe(400);
    const picture = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#888" } })
      .withExif({ IFD0: { Copyright: "dados-do-celular" } }).jpeg().toBuffer();
    expect((await send(new Uint8Array(picture))).status).toBe(201);
    const stored = await prisma.productPhoto.findFirstOrThrow();
    const metadata = await sharp(stored.large).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 1080, height: 1350 });
    expect(metadata.exif).toBeUndefined();
    expect((await show()).status).toBe(200);
  });
  it("não oferece unidades de lote vencido, que a reserva recusaria", async () => {
    const lot = { variantId: fixture.variant.id, locationId: fixture.location.id, quantity: 9 };
    await prisma.stockLot.create({ data: { ...lot, code: "VENCIDO", expiresOn: new Date("2020-01-01") } });
    expect((await getStoreProducts())[0].available).toBe(1);
    expect((await buy(orderInput(2))).status).toBe(400);
    expect((await buy(orderInput(1))).status).toBe(201);
  });
  it("mostra o saldo livre e esconde cor esgotada", async () => {
    await prisma.stockPosition.updateMany({ data: { quantity: 4, reservedQty: 3 } });
    expect((await getStoreProducts())[0]).toMatchObject({ available: 1, colors: [{ name: "Preto" }] });
    await prisma.stockPosition.updateMany({ data: { quantity: 3 } });
    expect((await getStoreProducts())[0]).toMatchObject({ available: 0, colors: [] });
  });
});
