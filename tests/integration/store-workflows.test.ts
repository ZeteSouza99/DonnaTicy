import { beforeEach, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { createFixture, resetDatabase, request, params } from "./fixtures";
import { POST as sell } from "@/app/api/orders/route";
import { PATCH as update } from "@/app/api/orders/[id]/route";
import {
  GET as closePreview,
  PUT as openDay,
  PATCH as moveCash,
  POST as closeDay,
} from "@/app/api/financial/closing/route";
import { POST as countStart } from "@/app/api/inventory/counts/route";
import { POST as countAct } from "@/app/api/inventory/counts/[id]/review/route";
import {
  GET as listRestock,
  POST as restock,
} from "@/app/api/purchasing/restock/route";
import {
  createInvoiceDraft,
  confirmInvoiceReceipt,
} from "@/services/invoice-receipt-service";
import { invoiceFixture } from "../fixtures/invoice-document";
import { POST as payable } from "@/app/api/invoices/[id]/payables/route";
import { POST as rule } from "@/app/api/crm/automations/route";
import { runAutomations } from "@/services/automation-service";
import { GET as pending } from "@/app/api/dashboard/pending/route";
import { PUT as editEntry } from "@/app/api/financial/entries/[id]/route";
let f: Awaited<ReturnType<typeof createFixture>>;
beforeEach(async () => {
  await resetDatabase();
  f = await createFixture();
});

it("bloqueia lote vencido em venda e reserva e permite destinação por perda", async () => {
  await prisma.stockLot.create({
    data: {
      variantId: f.variant.id,
      locationId: f.location.id,
      code: "VENCIDO",
      expiresOn: new Date("2001-01-01Z"),
      quantity: 10,
    },
  });
  for (const channel of ["STORE", "ECOMMERCE"]) {
    expect(
      (await sell(req("POST", "/api/orders", { ...sale(1), channel }))).status,
    ).toBe(400);
  }
  expect(await prisma.order.count()).toBe(0);
  expect((await prisma.stockPosition.findFirstOrThrow()).quantity).toBe(10);
  const { POST } = await import("@/app/api/inventory/movements/route");
  const loss = await POST(
    req("POST", "/api/inventory/movements", {
      fromLocationId: f.location.id,
      variantId: f.variant.id,
      reason: "LOSS",
      quantity: 2,
    }),
  );
  expect(loss.status).toBe(201);
  expect((await prisma.stockLot.findFirstOrThrow()).quantity).toBe(8);
});

it("recusa ajuste de contagem se outra operação movimentou o SKU após a abertura", async () => {
  const c = await (
    await countStart(
      req("POST", "/api/inventory/counts", { locationId: f.location.id }),
    )
  ).json();
  const act = (body: unknown) => {
    const r = req("POST", "/api/inventory/counts/" + c.id + "/review", body);
    r.headers.set("Idempotency-Key", randomUUID());
    return countAct(r, params(c.id));
  };
  expect(
    (await act({ action: "scan", code: f.variant.sku, quantity: 8 })).status,
  ).toBe(200);
  expect((await act({ action: "finish", zeroUncounted: false })).status).toBe(
    200,
  );
  expect((await sell(req("POST", "/api/orders", sale(1)))).status).toBe(201);
  expect((await act({ action: "apply" })).status).toBe(409);
  expect((await prisma.stockPosition.findFirstOrThrow()).quantity).toBe(9);
});
const req = (method: string, url: string, body?: unknown) =>
  request(method, url, f.token, body);
const sale = (n: number) => ({
  channel: "STORE",
  locationId: f.location.id,
  customerId: f.customer.id,
  items: [{ variantId: f.variant.id, quantity: n }],
  payments: [{ method: "PIX", amount: 100 * n }],
});
it("confere entrega com frete e forma real e congela os valores do fechamento", async () => {
  await prisma.cashOpening.deleteMany();
  const path = "/api/financial/closing";
  const before = await (await closePreview(req("GET", path))).json();
  const opening = { day: before.day, opening: 20 };
  expect(before.opening).toBeNull();
  expect((await sell(req("POST", "/api/orders", sale(1)))).status).toBe(409);
  expect((await closeDay(req("POST", path, {
    day: before.day, expected: before.expected, counted: before.expected, reason: "",
  }))).status).toBe(409);
  expect((await openDay(req("PUT", path, { ...opening, opening: -1 }))).status).toBe(400);
  const attempts = await Promise.all([openDay(req("PUT", path, opening)), openDay(req("PUT", path, opening))]);
  expect(attempts.map(a => a.status).sort()).toEqual([201, 409]);
  const order = await sell(
    req("POST", "/api/orders", {
      ...sale(1),
      channel: "ECOMMERCE",
      payOnDelivery: true,
      recipient: "Pessoa QA",
      shippingCost: 10,
      shippingAddress: {
        street: "Rua QA",
        number: "1",
        district: "Centro",
        city: "Manaus",
        zipCode: "",
        state: "AM",
      },
      payments: [{ method: "DEBIT", amount: 110 }],
    }),
  );
  expect(order.status).toBe(201);
  const o = await order.json();
  const patch = (b: unknown) =>
    update(req("PATCH", "/api/orders/" + o.id, b), params(o.id));
  for (const status of [
    "PICKING",
    "PACKED",
    "SHIPPED",
    "IN_TRANSIT",
    "OUT_FOR_DELIVERY",
  ])
    expect((await patch({ status })).status).toBe(200);
  const p = await prisma.paymentTransaction.findFirstOrThrow({
    where: { orderId: o.id },
  });
  const received = {
    id: p.id,
    previousMethod: "DEBIT",
    method: "CREDIT",
    installments: 2,
    amount: 110,
  };
  expect(
    (
      await patch({
        action: "receiveDelivery",
        payments: [{ ...received, amount: 109 }],
      })
    ).status,
  ).toBe(409);
  expect(
    (await patch({ action: "receiveDelivery", payments: [received] })).status,
  ).toBe(200);
  expect(
    (await patch({ action: "receiveDelivery", payments: [received] })).status,
  ).toBe(409);
  expect(
    await prisma.order.findUniqueOrThrow({ where: { id: o.id } }),
  ).toMatchObject({
    status: "DELIVERED",
    total: 110,
    shippingCost: 10,
    shippingAddress: expect.objectContaining({ recipient: "Pessoa QA" }),
  });
  expect(
    (await prisma.financialEntry.findFirstOrThrow({ where: { orderId: o.id } }))
      .paymentMethod,
  ).toBe("CREDIT");
  expect(
    (
      await sell(
        req("POST", "/api/orders", {
          ...sale(1),
          payments: [
            { method: "CASH", amount: 30 },
            { method: "PIX", amount: 70 },
          ],
        }),
      )
    ).status,
  ).toBe(201);
  const r = await closePreview(req("GET", path));
  expect(r.status).toBe(200);
  const s = await r.json();
  expect(s.expected).toEqual({ CASH: 50, PIX: 70, DEBIT: 0, CREDIT: 110 });
  const input = {
    day: s.day,
    opening: 999,
    expected: s.expected,
    counted: { ...s.expected, CASH: 49 },
    reason: "",
  };
  expect(
    (await closeDay(req("POST", "/api/financial/closing", input))).status,
  ).toBe(400);
  input.reason = "Conferência QA";
  expect(
    (await closeDay(req("POST", "/api/financial/closing", input))).status,
  ).toBe(201);
  const after = await (await closePreview(req("GET", path))).json();
  expect(after.saved.expected.opening).toBe(20);
  expect((await sell(req("POST", "/api/orders", sale(1)))).status).toBe(409);
  expect((await openDay(req("PUT", path, opening))).status).toBe(409);
  expect(
    (await closeDay(req("POST", "/api/financial/closing", input))).status,
  ).toBe(409);
  expect((await openDay(req("PUT", path, { ...opening, opening: 10, afterShift: 1 }))).status).toBe(400);
  const reopen = (closingId: string) => openDay(req("PUT", path, { day: after.day, closingId }));
  const attemptsToReopen = await Promise.all([reopen(after.saved.id), reopen(after.saved.id)]);
  expect(attemptsToReopen.map(r => r.status).sort()).toEqual([201, 409]);
  const next = await (await closePreview(req("GET", path))).json();
  expect(next.expected).toEqual(s.expected);
  expect(next.openingId).toBe(after.openingId);
  expect(next.revision).toBe(1);
  expect(next.earlierClosings[0].counted.CASH).toBe(49);
  const movement = (kind: string, amount: number, key = randomUUID(), revision = next.revision) => {
    const r = req("PATCH", path, { day: next.day, kind, amount, openingId: next.openingId, revision, reason: "Conferência QA" });
    r.headers.set("Idempotency-Key", key);
    return moveCash(r);
  };
  const key = randomUUID();
  expect((await movement("SUPPLY", 15, key)).status).toBe(200);
  expect((await movement("SUPPLY", 15, key)).status).toBe(200);
  expect((await movement("WITHDRAWAL", 66)).status).toBe(400);
  expect((await movement("WITHDRAWAL", 5)).status).toBe(200);
  expect((await movement("SUPPLY", 5, randomUUID(), after.revision)).status).toBe(409);
  expect((await sell(req("POST", "/api/orders", { ...sale(1), cashOpeningId: after.openingId }))).status).toBe(409);
  expect((await sell(req("POST", "/api/orders", sale(1)))).status).toBe(201);
  const updated = await (await closePreview(req("GET", path))).json();
  expect(updated.expected).toEqual({ CASH: 60, PIX: 170, DEBIT: 0, CREDIT: 110 });
  expect(updated.movements).toHaveLength(2);
  expect((await closeDay(req("POST", path, input))).status).toBe(409);
  const closeAgain = { day: next.day, expected: updated.expected, counted: updated.expected, reason: "", revision: next.revision };
  expect((await closeDay(req("POST", path, closeAgain))).status).toBe(201);
  const closedAgain = await (await closePreview(req("GET", path))).json();
  expect((await reopen(after.saved.id)).status).toBe(409);
  expect((await reopen(closedAgain.saved.id)).status).toBe(201);
  const reopenedAgain = await (await closePreview(req("GET", path))).json();
  expect(reopenedAgain.earlierClosings).toHaveLength(2);
  expect(reopenedAgain.expected).toEqual(updated.expected);
  expect(await prisma.cashOpening.count()).toBe(1);
});
it("consolida o dia que já tinha duas aberturas antigas sem duplicar o troco nem descontar vendas", async () => {
  const path = "/api/financial/closing";
  const first = await prisma.cashOpening.findFirstOrThrow();
  await prisma.cashOpening.update({ where: { id: first.id }, data: { amount: 100 } });
  expect((await sell(req("POST", "/api/orders", sale(1)))).status).toBe(201);
  await prisma.cashMovement.create({ data: { openingId: first.id, amount: 10, kind: "SUPPLY", reason: "Troco", actorId: f.user.id } });
  const snapshot = await (await closePreview(req("GET", path))).json();
  expect((await closeDay(req("POST", path, { day: first.day, expected: snapshot.expected, counted: snapshot.expected, reason: "" }))).status).toBe(201);
  await prisma.cashOpening.create({ data: { day: first.day, locationId: first.locationId, actorId: f.user.id, shift: 2, amount: 120 } });
  const current = await (await closePreview(req("GET", path))).json();
  expect(current.opening).toBe(100);
  expect(current.expected).toEqual({ CASH: 110, PIX: 100, DEBIT: 0, CREDIT: 0 });
  expect(current.earlierClosings).toHaveLength(1);
  expect(current.movements).toHaveLength(1);
});
it("serializa venda e fechamento disputando o mesmo caixa", async () => {
  const path = "/api/financial/closing";
  const first = await (await closePreview(req("GET", path))).json();
  const [saleResult, closeResult] = await Promise.all([
    sell(req("POST", "/api/orders", sale(1))),
    closeDay(req("POST", path, { day: first.day, shift: first.shift, expected: first.expected, counted: first.expected, reason: "" })),
  ]);
  expect([saleResult.status, closeResult.status].sort()).toEqual([201, 409]);
  const state = await (await closePreview(req("GET", path))).json();
  if (state.saved) {
    expect(await prisma.order.count()).toBe(0);
    expect(state.saved.expected.PIX).toBe(0);
  } else {
    expect(state.expected.PIX).toBe(100);
    expect(await prisma.order.count({ where: { cashOpeningId: first.openingId } })).toBe(1);
  }
});
it("exige fechar o turno do dia anterior antes de abrir e vender no novo dia", async () => {
  const path = "/api/financial/closing";
  const today = await (await closePreview(req("GET", path))).json();
  const previous = new Date(Date.parse(today.day + "T12:00:00Z") - 86400000).toISOString().slice(0, 10);
  await prisma.cashOpening.update({ where: { id: today.openingId }, data: { day: previous, amount: 80 } });
  expect((await sell(req("POST", "/api/orders", sale(1)))).status).toBe(409);
  const start = () => openDay(req("PUT", path, { day: today.day, opening: 25 }));
  expect((await start()).status).toBe(409);
  const old = await (await closePreview(req("GET", path + "?day=" + previous))).json();
  expect(old.expected.CASH).toBe(80);
  expect((await closeDay(req("POST", path, { day: previous, shift: 1, expected: old.expected, counted: old.expected, reason: "" }))).status).toBe(201);
  expect((await start()).status).toBe(201);
  const now = await (await closePreview(req("GET", path))).json();
  expect(now.expected.CASH).toBe(25);
  expect((await sell(req("POST", "/api/orders", { ...sale(1), cashOpeningId: today.openingId }))).status).toBe(409);
  expect((await sell(req("POST", "/api/orders", { ...sale(1), cashOpeningId: now.openingId }))).status).toBe(201);
});
it("rastreia saídas pelos lotes que vencem primeiro, estorna no cancelamento e vincula parcelas sem duplicar", async () => {
  const doc = invoiceFixture();
  doc.installments = [
    { due: "2027-01-01", amount: 60 },
    { due: "2027-02-01", amount: 50 },
  ];
  doc.items[0].lots = [
    { code: "A", quantity: 1, expiresOn: "2031-01-01" },
    { code: "B", quantity: 3, expiresOn: "2032-01-01" },
  ];
  const job = await createInvoiceDraft(f.user.id, doc);
  const input = {
    locationId: f.location.id,
    lineId: f.product.lineId,
    collectionId: f.product.collectionId,
    confirmed: true,
    items: [
      {
        line: 1,
        salePrice: 0,
        allocations: [
          { variantId: f.variant.id, quantity: 4, lots: doc.items[0].lots },
        ],
      },
    ],
  };
  const result = (await confirmInvoiceReceipt(job.id, f.user.id, input)) as {
    invoiceId: string;
  };
  const i = await prisma.invoiceItem.findFirstOrThrow();
  expect(i.previousUnitCost).toEqual(40);
  const lots = () => prisma.stockLot.findMany({ orderBy: { code: "asc" } });
  expect((await lots()).map((x) => x.quantity)).toEqual([1, 3]);
  const sold = await sell(req("POST", "/api/orders", sale(2)));
  expect(sold.status).toBe(201);
  const o = await sold.json();
  expect((await lots()).map((x) => x.quantity)).toEqual([0, 2]);
  const cancel = await update(
    req("PATCH", "/api/orders/" + o.id, {
      status: "CANCELLED",
      cancelReason: "Teste local",
      confirmReturn: true,
    }),
    params(o.id),
  );
  expect(cancel.status).toBe(200);
  expect((await lots()).map((x) => x.quantity)).toEqual([1, 3]);
  expect(await prisma.lotAllocation.count()).toBe(4);
  const make = (installments: unknown) =>
    payable(
      req("POST", "/api/invoices/" + result.invoiceId + "/payables", {
        installments,
      }),
      params(result.invoiceId),
    );
  expect((await make([{ due: "2027-01-01", amount: 1 }])).status).toBe(400);
  expect((await make(doc.installments)).status).toBe(201);
  expect((await make(doc.installments)).status).toBe(409);
  expect(
    await prisma.financialEntry.count({
      where: { sourceInvoiceId: result.invoiceId },
    }),
  ).toBe(2);
  const bill = await prisma.financialEntry.findFirstOrThrow({
    where: { sourceInvoiceId: result.invoiceId },
  });
  expect(
    (
      await editEntry(
        req("PUT", "/api/financial/entries/" + bill.id, { amount: 99 }),
        params(bill.id),
      )
    ).status,
  ).toBe(409);
});
it("conta por leitor sem duplicar reenvio e exige aprovação para ajustar", async () => {
  const count = await (
    await countStart(
      req("POST", "/api/inventory/counts", { locationId: f.location.id }),
    )
  ).json();
  const act = (b: unknown, key: string = randomUUID()) => {
    const r = req("POST", "/api/inventory/counts/" + count.id + "/review", b);
    r.headers.set("Idempotency-Key", key);
    return countAct(r, params(count.id));
  };
  const key = randomUUID(),
    scan = { action: "scan", code: f.variant.sku, quantity: 8 };
  expect((await act(scan, key)).status).toBe(200);
  expect((await act(scan, key)).status).toBe(200);
  expect((await act({ action: "apply" })).status).toBe(409);
  expect((await act({ action: "finish", zeroUncounted: false })).status).toBe(
    200,
  );
  expect((await prisma.stockPosition.findFirstOrThrow()).quantity).toBe(10);
  expect((await act({ action: "apply" })).status).toBe(200);
  expect((await prisma.stockPosition.findFirstOrThrow()).quantity).toBe(8);
  expect((await act({ action: "apply" })).status).toBe(409);
});
it("sugere reposição líquida, respeita pedidos abertos e concilia o recebimento", async () => {
  await prisma.stockPosition.updateMany({
    data: { minStock: 10, maxStock: 15 },
  });
  const doc = invoiceFixture();
  const s = await prisma.supplier.create({
    data: {
      cnpj: doc.supplierDocument,
      companyName: doc.supplierName,
      type: "FULL_PACKAGE",
    },
  });
  const action = (b: unknown) =>
    restock(req("POST", "/api/purchasing/restock", b));
  const draft = {
    action: "draft",
    variantId: f.variant.id,
    locationId: f.location.id,
    supplierId: s.id,
    quantity: 5,
  };
  const r = await action(draft);
  expect(r.status).toBe(200);
  expect((await action(draft)).status).toBe(409);
  const line = await r.json();
  expect((await action({ action: "order", id: line.id })).status).toBe(200);
  const list = await (
    await listRestock(req("GET", "/api/purchasing/restock"))
  ).json();
  expect(list.suggestions[0].suggested).toBe(0);
  const j = await createInvoiceDraft(f.user.id, doc);
  await confirmInvoiceReceipt(j.id, f.user.id, {
    locationId: f.location.id,
    lineId: f.product.lineId,
    collectionId: f.product.collectionId,
    confirmed: true,
    items: [
      {
        line: 1,
        salePrice: 0,
        allocations: [{ quantity: 4, variantId: f.variant.id }],
      },
    ],
  });
  expect(await prisma.retailRestock.findFirstOrThrow()).toMatchObject({
    received: 4,
    status: "ORDERED",
  });
});
it("prepara uma única regra pós-venda e exige opt-in antes de criar tarefa interna", async () => {
  const pre = () =>
    rule(req("POST", "/api/crm/automations", { preset: "post-sale" }));
  const r = await (await pre()).json();
  expect(r.isActive).toBe(false);
  await pre();
  expect(await prisma.automationTrigger.count()).toBe(1);
  await prisma.automationTrigger.update({
    where: { id: r.id },
    data: { isActive: true },
  });
  await sell(req("POST", "/api/orders", sale(1)));
  await runAutomations();
  expect(await prisma.crmTask.count()).toBe(0);
  await prisma.customer.update({
    where: { id: f.customer.id },
    data: { whatsappOptIn: true },
  });
  await runAutomations();
  await runAutomations();
  expect(await prisma.crmTask.count()).toBe(1);
  expect((await pending(req("GET", "/api/dashboard/pending"))).status).toBe(
    200,
  );
});
