import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { integrationDatabaseUrl } from "./database";
import { GET as getOrder } from "@/app/api/orders/[id]/route";
import { POST as exchange } from "@/app/api/sales/exchanges/route";
import { POST as createPurchase } from "@/app/api/purchasing/orders/route";
import { PATCH as transitionPurchase } from "@/app/api/purchasing/orders/[id]/route";
import { GET as supplierReport } from "@/app/api/reports/suppliers/route";
import { POST as createProduction } from "@/app/api/purchasing/production/route";
import { PATCH as transitionProduction } from "@/app/api/purchasing/production/[id]/route";
import { POST as ship } from "@/app/api/logistics/shipments/route";
import { PUT as track } from "@/app/api/logistics/shipments/[id]/route";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { signToken } from "@/lib/auth";
import { POST as createOrder } from "@/app/api/orders/route";
import { PATCH as changeStatus } from "@/app/api/orders/[id]/route";
import { POST as createInvoice } from "@/app/api/invoices/route";
import { PUT as editInvoice } from "@/app/api/invoices/[id]/route";
import { DELETE as archiveProduct } from "@/app/api/catalog/products/[id]/route";
import { POST as archiveBulk } from "@/app/api/catalog/products/bulk-delete/route";
import { GET as getAbc } from "@/app/api/reports/abc/route";
import { GET as getKpis } from "@/app/api/dashboard/kpis/route";
import { GET as customerReport } from "@/app/api/reports/customers/route";
import { POST as countStock } from "@/app/api/inventory/counts/route";
import { GET as getCount, PATCH as updateCount } from "@/app/api/inventory/counts/[id]/route";
import { PATCH as adjustStock } from "@/app/api/inventory/stock/[id]/route";
import { POST as loyalty } from "@/app/api/crm/loyalty/route";
import { updateOrderStatus } from "@/services/order-status-service";
import { expirePendingOrders } from "@/services/maintenance-service";
import { runAutomations } from "@/services/automation-service";
import { provisionAdmin } from "../../scripts/provision-admin";
import { createFixture, params, request, resetDatabase } from "./fixtures";

let f: Awaited<ReturnType<typeof createFixture>>;
beforeEach(async () => {
  await resetDatabase();
  f = await createFixture();
});
afterAll(() => prisma.$disconnect());

async function sale(channel: "STORE" | "ECOMMERCE") {
  const response = await createOrder(request("POST", "/api/orders", f.token, {
    channel, customerId: f.customer.id, locationId: f.location.id,
    items: [{ variantId: f.variant.id, quantity: 1 }], payments: [{ method: "PIX", amount: 100 }],
  }));
  expect(response.status).toBe(201);
  return response.json() as Promise<{ id: string }>;
}

it("preserva o pagamento confirmado entre a seleção do cron e a trava", async () => {
  const { id } = await sale("ECOMMERCE");
  await prisma.order.update({ where: { id }, data: { placedAt: new Date("2020-01-01") } });
  let expiration: Promise<number> | undefined;
  await prisma.$transaction(async tx => {
    await updateOrderStatus(tx, { id, input: { status: "PAID" }, session: null });
    const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    expiration = expirePendingOrders();
    // A expiração já selecionou o pedido e espera o commit desta baixa.
    await vi.waitFor(async () => {
      const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS(SELECT 1 FROM pg_stat_activity
          WHERE ${connection.pid}::int = ANY(pg_blocking_pids(pid))) AS waiting`;
      expect(row.waiting).toBe(true);
    }, { timeout: 5000, interval: 20 });
  }, { timeout: 10000 });
  expect(await expiration).toBe(0);
  expect((await prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe("PAID");
  expect(await prisma.financialEntry.count({ where: { cancellationOrderId: id } })).toBe(0);
  expect(await prisma.stockPosition.findFirst()).toMatchObject({ quantity: 10, reservedQty: 1 });
});

it("recusa a baixa posterior quando a expiração vence primeiro", async () => {
  const { id } = await sale("ECOMMERCE");
  await prisma.order.update({ where: { id }, data: { placedAt: new Date("2020-01-01") } });
  expect(await expirePendingOrders()).toBe(1);
  expect((await changeStatus(request("PATCH", "/api/orders/" + id, f.token, { status: "PAID" }), params(id))).status).toBe(400);
  expect(await prisma.stockPosition.findFirst()).toMatchObject({ quantity: 10, reservedQty: 0 });
});

it("concilia valor, frete e competência da nota e preserva a despesa liquidada", async () => {
  const response = await createInvoice(request("POST", "/api/invoices", f.token,
    { productsTotal: 100, freight: 10, issueDate: "2026-11-01" }));
  expect(response.status).toBe(201);
  const { id } = await response.json();
  const edit = (input: object) => editInvoice(request("PUT", "/api/invoices/" + id, f.token, input), params(id));
  expect((await edit({ productsTotal: 150 })).status).toBe(200);
  const payable = () => prisma.financialEntry.findUniqueOrThrow({ where: { invoiceId: id } });
  expect(Number((await payable()).amount)).toBe(160);
  const edits = await Promise.all([edit({ freight: 20 }), edit({ issueDate: "2026-11-03" })]);
  expect(edits.map(r => r.status)).toEqual([200, 200]);
  expect(Number((await payable()).amount)).toBe(170);
  expect((await payable()).competenceDate.toISOString().slice(0, 10)).toBe("2026-11-03");
  await prisma.$executeRawUnsafe(`CREATE FUNCTION fail_invoice_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'auditoria sintética indisponível'; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_invoice_audit BEFORE INSERT ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION fail_invoice_audit()`);
  try {
    expect((await edit({ freight: 80 })).status).toBe(500);
  } finally {
    await prisma.$executeRawUnsafe("DROP TRIGGER fail_invoice_audit ON audit_logs");
    await prisma.$executeRawUnsafe("DROP FUNCTION fail_invoice_audit()");
  }
  expect(Number((await payable()).amount)).toBe(170);
  expect(Number((await prisma.invoice.findUniqueOrThrow({ where: { id } })).invoiceTotal)).toBe(170);
  await prisma.financialEntry.update({ where: { invoiceId: id }, data: { status: "PAID" } });
  expect((await edit({ productsTotal: 200 })).status).toBe(409);
  expect(Number((await prisma.invoice.findUniqueOrThrow({ where: { id } })).invoiceTotal)).toBe(170);
});

it("bloqueia os dois caminhos de arquivamento com saldo em qualquer local e libera saldo zero", async () => {
  const archive = () => archiveProduct(request("DELETE", "/api/catalog/products/" + f.product.id, f.token), params(f.product.id));
  const bulk = () => archiveBulk(request("POST", "/api/catalog/products/bulk-delete", f.token, { ids: [f.product.id] }));
  expect((await bulk()).status).toBe(409);
  await prisma.stockPosition.updateMany({data:{quantity:2,reservedQty:1}});
  expect((await archive()).status).toBe(409);
  expect((await prisma.product.findUniqueOrThrow({ where: { id: f.product.id } })).deletedAt).toBeNull();
  await prisma.stockPosition.updateMany({ data: { quantity: 0, reservedQty: 0 } });
  expect((await bulk()).status).toBe(200);
  await expect(prisma.stockPosition.updateMany({ where: { variantId: f.variant.id }, data: { quantity: 1 } })).rejects.toThrow();
});

it("concilia a curva ABC e o painel com um produto dominante e um pagamento pendente", async () => {
  await sale("STORE");
  await sale("ECOMMERCE");
  const abc = await (await getAbc(request("GET", "/api/reports/abc", f.token))).json();
  const dashboard = await (await getKpis(request("GET", "/api/dashboard/kpis", f.token))).json();
  expect(abc.summary.totalRevenue).toBe(100);
  expect(abc.summary.totalRevenue).toBe(dashboard.kpis.faturamentoMes);
  expect(abc.rows[0].abcClass).toBe("A");
});

it("registra o delta do ajuste e rejeita a edição aberta antes de uma venda", async () => {
  const pos = await prisma.stockPosition.findFirstOrThrow();
  const edit = (quantity: number, expectedQuantity: number) => adjustStock(request("PATCH", "/api/inventory/stock/" + pos.id,
    f.token, { quantity, expectedQuantity }), params(pos.id));
  await sale("STORE");
  expect((await edit(11, 10)).status).toBe(409);
  expect((await edit(11, 9)).status).toBe(200);
  expect(await prisma.stockMovement.findFirst({ where: { reason: "ADJUSTMENT" } })).toMatchObject({
    quantity: 2, toLocationId: f.location.id,
  });
});

it("valida todos os itens antes de fechar uma contagem", async () => {
  const response = await countStock(request("POST", "/api/inventory/counts", f.token, { locationId: f.location.id }));
  const { id } = await response.json();
  const route = "/api/inventory/counts/" + id;
  const patch = (items: object[]) => updateCount(request("PATCH", route, f.token, { items }), params(id));
  const item = { variantId: f.variant.id, countedQty: 10 };
  for (const invalid of [[item, item], [{ ...item, countedQty: -1 }], [item, { ...item, variantId: "missing" }]]) {
    expect((await patch(invalid)).status).toBe(400);
  }
  const outcomes = await Promise.all([patch([item]), patch([item])]);
  expect(outcomes.map(r => r.status).sort()).toEqual([200, 409]);
  const page = await (await getCount(request("GET", route + "?page=2&limit=1", f.token), params(id))).json();
  expect(page).toMatchObject({ items: [], totalPages: 1, countedItems: 1 });
});

it("limita dados pessoais do relatório e preserva uma conta desativada no provisionamento", async () => {
  await prisma.customer.update({ where: { id: f.customer.id }, data: { email: "test@example.test" } });
  for (const role of ["BUYER", "VIEWER", "SUPER_ADMIN"] as const) {
    const token = await signToken({ sub: f.user.id, email: f.user.email, role, locationId: f.location.id, tokenVersion: 0 });
    const response = await customerReport(request("GET", "/api/reports/customers", token));
    if (role === "SUPER_ADMIN") expect((await response.json()).rows[0].email).toBe("test@example.test");
    else expect(response.status).toBe(401);
  }
  vi.stubEnv("SEED_ADMIN_EMAIL", f.user.email);
  try {
    await prisma.user.update({ where: { id: f.user.id }, data: { isActive: false } });
    await expect(provisionAdmin(prisma)).rejects.toThrow("ativa");
    expect(await prisma.user.findUnique({ where: { id: f.user.id } })).toMatchObject({ isActive: false, role: "SUPER_ADMIN" });
  } finally { vi.unstubAllEnvs(); }
});

it("serializa resgates, valida o sinal e deduplica a chave da operação", async () => {
  await prisma.customer.update({ where: { id: f.customer.id }, data: { loyaltyPoints: 10 } });
  const redeem = (points: number, key: string) => {
    const req = request("POST", "/api/crm/loyalty", f.token, { customerId: f.customer.id, points, type: "REDEEM" });
    req.headers.set("Idempotency-Key", key);
    return loyalty(req);
  };
  expect((await redeem(2, "invalid-sign-0001")).status).toBe(400);
  const keys = ["loyalty-operation-01", "loyalty-operation-02"];
  const responses = await Promise.all(keys.map(k => redeem(-8, k)));
  expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
  expect((await redeem(-8, keys[responses.findIndex(r => r.ok)])).status).toBe(201);
  expect(await prisma.loyaltyTransaction.count()).toBe(1);
  expect((await prisma.customer.findUniqueOrThrow({ where: { id: f.customer.id } })).loyaltyPoints).toBe(2);
});

it("avalia a 101ª regra após um lote completo de regras ativas", async () => {
  await prisma.automationTrigger.createMany({ data: Array.from({ length: 101 }, (_, i) => ({
    name: "Regra " + i, conditionType: "LTV_MILESTONE" as const, conditionConfig: { amount: 1000 },
    actionType: "CREATE_TASK" as const, actionConfig: { title: "Conferir" }, channels: [],
  })) });
  await runAutomations();
  expect(await prisma.automationTrigger.count({ where: { lastEvaluatedAt: null } })).toBe(1);
  await runAutomations();
  expect(await prisma.automationTrigger.count({ where: { lastEvaluatedAt: null } })).toBe(0);
});

it("somente o administrador pode efetuar trocas entre locais ativos", async () => {
  const { id } = await sale("STORE");
  const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: id } });
  const other = await prisma.location.create({ data: { name: "Filial", code: "FIL", type: "STORE", isActive:false } });
  const input = { orderId: id, locationId: other.id, returnedItems: [{ orderItemId: item.id, quantity: 1 }], newItems: [] };
  const route = "/api/sales/exchanges";
  for (const locationId of [f.location.id, other.id, null]) {
    const seller = await signToken({ sub: f.user.id, email: f.user.email, role: "SELLER", tokenVersion: 0, locationId });
    const detail = await getOrder(request("GET", "/api/orders/" + id, seller), params(id));
    expect(detail.status).toBe(401);
    expect((await exchange(request("POST", route, seller, input))).status).toBe(401);
  }
  await prisma.location.update({ where: { id: other.id }, data: { isActive: false } });
  expect((await exchange(request("POST", route, f.token, input))).status).toBe(400);
  input.locationId = f.location.id;
  expect((await exchange(request("POST", route, f.token, input))).status).toBe(201);
});

it("homologa pedido de compra, produção, expedição e valor comprometido", async () => {
  const supplier = await prisma.supplier.create({ data: { type: "FULL_PACKAGE", cnpj: "TEST-01", companyName: "Teste" } });
  const material = await prisma.rawMaterial.create({ data: {
    code: "MAT", name: "Tecido teste", category: "TECIDO", unitOfMeasure: "METRO", unitCost: 3, leadTimeDays: 1,
  } });
  const purchase = async () => {
    const r = await createPurchase(request("POST", "/api/purchasing/orders", f.token, {
      supplierId: supplier.id, items: [{ rawMaterialId: material.id, quantity: 3, unitPrice: 10 }],
    }));
    expect(r.status).toBe(201);
    return (await r.json()).id as string;
  };
  const step = (id: string, status: string) => transitionPurchase(request("PATCH", "/api/purchasing/orders/" + id, f.token, { status }), params(id));
  await purchase(); // rascunho
  expect((await step(await purchase(), "CANCELLED")).status).toBe(200);
  const po = await purchase();
  for (const status of ["PENDING_APPROVAL", "APPROVED", "SENT_TO_SUPPLIER", "PARTIALLY_RECEIVED"]) {
    expect((await step(po, status)).status).toBe(200);
  }
  const report = await (await supplierReport(request("GET", "/api/reports/suppliers", f.token))).json();
  expect(report.summary).toMatchObject({ totalOrders: 3, committedAmount: 30 });

  const created = await createProduction(request("POST", "/api/purchasing/production", f.token, {
    supplierId: supplier.id, items: [{ productId: f.product.id, variantId: f.variant.id, quantity: 2 }],
  }));
  expect(created.status).toBe(201);
  const { id } = await created.json();
  const production = (status: string) => transitionProduction(request("PATCH", "/api/purchasing/production/" + id, f.token, { status }), params(id));
  expect((await production("COMPLETED")).status).toBe(400);
  for (const status of ["APPROVED", "MATERIAL_SENT", "IN_PRODUCTION", "QUALITY_INSPECTION", "COMPLETED"]) {
    expect((await production(status)).status).toBe(200);
  }
  expect((await production("DRAFT")).status).toBe(400);

  const remote = await sale("ECOMMERCE");
  for (const status of ["PAID", "PICKING", "PACKED", "SHIPPED"]) {
    expect((await changeStatus(request("PATCH", "/api/orders/" + remote.id, f.token, { status }), params(remote.id))).status).toBe(200);
  }
  const shipment = await ship(request("POST", "/api/logistics/shipments", f.token, {
    orderId: remote.id, carrier: "OWN_FLEET", priority: "P3_STANDARD",
  }));
  expect(shipment.status).toBe(201);
  const shipmentId = (await shipment.json()).id;
  expect((await track(request("PUT", "/api/logistics/shipments/" + shipmentId, f.token,
    { trackingCode: "TESTE", shippedAt: new Date().toISOString() }), params(shipmentId))).status).toBe(200);
});

it("permite consultar todas as 201 variantes de uma contagem", async () => {
  const count = await prisma.inventoryCount.create({ data: {
    locationId: f.location.id, startedAt: new Date(), totalItems: 201,
    items: { create: Array.from({ length: 201 }, (_, i) => ({ variantId: "snapshot-" + i, expectedQty: 0 })) },
  } });
  const route = "/api/inventory/counts/" + count.id;
  const ids = new Set<string>();
  for (const page of [1, 2]) {
    const result = await (await getCount(request("GET", route + "?limit=200&page=" + page, f.token), params(count.id))).json();
    expect(result.totalPages).toBe(2);
    for (const item of result.items) ids.add(item.variantId);
  }
  expect(ids.size).toBe(201);
});

it("uma devolução de peça arquivada com saldo zero volta ao estoque visível", async () => {
  await prisma.stockPosition.updateMany({ data: { quantity: 1 } });
  const order = await sale("STORE");
  expect((await archiveProduct(request("DELETE", "/api/catalog/products/" + f.product.id, f.token), params(f.product.id))).status).toBe(200);
  const original = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
  const result = await exchange(request("POST", "/api/sales/exchanges", f.token, {
    orderId: order.id, locationId: f.location.id, returnedItems: [{ orderItemId: original.id, quantity: 1 }], newItems: [],
  }));
  expect(result.status).toBe(201);
  expect(await prisma.product.findUnique({ where: { id: f.product.id } })).toMatchObject({ deletedAt: null });
  expect(await prisma.stockPosition.findFirst()).toMatchObject({ quantity: 1 });
});

it("consolida estoque e reservas do CD sem duplicar o saldo da loja", async () => {
  const client=new Client({connectionString:integrationDatabaseUrl()});
  await client.connect();
  try {
    // Ensaio apenas no cluster descartável: transação externa desfeita ao final.
    await client.query("BEGIN");
    await client.query("DROP FUNCTION require_operating_store() CASCADE");
    await client.query("DROP INDEX single_operating_store");
    await client.query("ALTER TABLE locations DROP CONSTRAINT active_location_is_store");
    await client.query("ALTER TABLE orders DROP COLUMN pay_on_delivery");
    await client.query("INSERT INTO locations(id,name,code,type,updated_at) VALUES ('legacy-cd','CD','CD','WAREHOUSE',now())");
    await client.query("INSERT INTO stock_positions(id,variant_id,location_id,quantity,reserved_qty,updated_at) VALUES ('cd-pos',$1,'legacy-cd',7,2,now())",[f.variant.id]);
    await client.query("UPDATE users SET location_id='legacy-cd' WHERE id=$1",[f.user.id]);
    await client.query("UPDATE product_variants SET deleted_at=now() WHERE id=$1",[f.variant.id]);
    const migration=await readFile("prisma/migrations/20261125000300_store_sales/migration.sql","utf8");
    await client.query(migration.replace(/^BEGIN;/,"").replace(/COMMIT;\s*$/,""));
    expect((await client.query("SELECT quantity,reserved_qty,location_id FROM stock_positions WHERE variant_id=$1",[f.variant.id])).rows)
      .toEqual([{quantity:17,reserved_qty:2,location_id:f.location.id}]);
    expect((await client.query("SELECT deleted_at IS NOT NULL AS archived FROM product_variants WHERE id=$1",[f.variant.id])).rows[0].archived).toBe(true);
    expect((await client.query("SELECT tgenabled FROM pg_trigger WHERE tgrelid='stock_positions'::regclass AND tgname='stock_active_variant'")).rows[0].tgenabled).toBe("O");
    expect((await client.query("SELECT id FROM locations WHERE is_active AND deleted_at IS NULL")).rows).toEqual([{id:f.location.id}]);
    expect((await client.query("SELECT location_id FROM users WHERE id=$1",[f.user.id])).rows[0].location_id).toBe(f.location.id);
  } finally {await client.query("ROLLBACK");await client.end();}
});
