import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const base = process.env.DONNA_QA_ORIGIN;
assert.equal(new URL(base).hostname, "127.0.0.1");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "127.0.0.1");
assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/donnaticy_test_/);
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  let page;
  try {
    const c = await b.newContext({ baseURL: base });
    const api = c.request;
    const auth = await api.post("/api/auth/login", {
      data: {
        email: "operator@example.test",
        password: "Integration-only-123",
      },
    });
    assert.equal(auth.status(), 200);
    const cookie = auth.headers()["set-cookie"].split(";")[0],
      split = cookie.indexOf("=");
    await c.addCookies([
      {
        name: cookie.slice(0, split),
        value: cookie.slice(split + 1),
        domain: "127.0.0.1",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    page = await c.newPage();
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => {
      window.print = () => {
        window.__printed = true;
      };
    });
    await page.route("**/127.0.0.1:15555/**", (r) => r.abort());
    const get = async (url) => {
      const r = await api.get(url);
      assert.ok(r.ok(), "GET " + url + " " + r.status());
      return r.json();
    };
    const post = async (url, data) => {
      const r = await api.post(url, { data });
      assert.ok(
        r.ok(),
        "POST " + url + " " + r.status() + " " + (await r.text()).slice(0, 130),
      );
      return r.json();
    };
    const v = await get("/api/catalog/variants/lookup?code=TEST-PRETO-M"),
      opts = await get("/api/imports/invoices"),
      cat = opts.categories.find((x) => x.name === "Teste").id,
      line = opts.lines[0].id,
      col = opts.collections[0].id;
    const cust = (await get("/api/customers?search=Cliente")).data[0];
    const url = (u) => page.goto(u);
    await url("/dashboard/vendas");
    await page.getByRole("link", { name: "Abrir caixa" }).click();
    const openingAmount = page.getByLabel("Fundo inicial em dinheiro");
    const confirmOpening = page.getByRole("button", { name: "Confirmar abertura" });
    const openingViewport = page.viewportSize();
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await openingAmount.focus();
      const field = await openingAmount.boundingBox();
      const button = await confirmOpening.boundingBox();
      assert.ok(field && button && button.y >= field.y + field.height + 12,
        "O botão de abertura deve ficar abaixo do campo de troco com espaço para o contorno de foco.");
    }
    await page.setViewportSize(openingViewport);
    await openingAmount.fill("80");
    await page.route("**/api/financial/closing", route => route.fulfill({
      status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Abertura indisponível" } }),
    }), { times: 1 });
    await confirmOpening.click();
    await page.getByRole("alert").filter({ hasText: "Abertura indisponível" }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/dashboard/vendas/caixa");
    assert.equal(await openingAmount.inputValue(), "80");
    await confirmOpening.click();
    await page.waitForURL("**/dashboard/vendas");
    await page.getByRole("heading", { name: "Nova venda", exact: true }).waitFor();
    await page.reload();
    assert.equal((await get("/api/financial/closing")).opening, 80);
    let scan = page.getByPlaceholder(/Leia o código de barras/);
    await scan.fill("Camiseta Teste");
    await page.getByText(/1 resultado/).waitFor();
    await scan.press("Enter");
    await page
      .getByText(/Código desconhecido/)
      .first()
      .waitFor();
    assert.ok(
      await page
        .getByRole("button", { name: "PAGAMENTO", exact: true })
        .isDisabled(),
    );
    await page.route(
      "**/api/catalog/variants/lookup?code=TEST-PRETO-M",
      async (r) => {
        await new Promise((res) => setTimeout(res, 120));
        await r.continue();
      },
    );
    for (let n = 0; n < 2; n++) {
      await scan.fill("TEST-PRETO-M");
      await scan.press("Enter");
    }
    await page.getByRole("button", { name: "Pix rápido" }).waitFor();
    await page.getByLabel("Nome para guardar atendimento").fill("Compra A");
    await page.getByRole("button", { name: "Guardar atendimento" }).click();
    assert.equal(
      (
        await api.put("/api/catalog/products/" + v.product.id, {
          data: { basePrice: 105 },
        })
      ).status(),
      200,
    );
    await page.reload();
    await page.getByRole("button", { name: "Retomar Compra A" }).click();
    await page.getByText(/Atendimento retomado/).waitFor();
    await page.getByRole("button", { name: "Pix rápido" }).click();
    await page
      .getByLabel("Buscar cliente por nome ou telefone")
      .fill(cust.fullName);
    await page.getByLabel("Selecionar cliente").selectOption(cust.id);
    const sold = page.waitForResponse(
      (r) => r.url().endsWith("/api/orders") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Finalizar Venda" }).click();
    const sr = await sold;
    assert.equal(sr.status(), 201);
    const order = await sr.json();
    assert.equal(Number(order.total), 210);
    console.log(
      "PDV: consulta desconhecida, duas leituras rápidas, atendimento guardado/retomado e Pix confirmado.",
    );
    await url("/dashboard/vendas/troca");
    const receipt = page.getByPlaceholder(/Buscar por código do pedido/);
    await receipt.fill(order.code);
    await receipt.press("Enter");
    const back = page.getByLabel("Ler peça devolvida");
    await back.fill(v.sku);
    await back.press("Enter");
    await page.getByRole("button", { name: "Trocar pedido" }).waitFor();
    const exchange = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/api/sales/exchanges"),
    );
    await page.getByRole("button", { name: "Confirmar troca" }).click();
    const returned = await exchange;
    assert.equal(returned.status(), 201);
    console.log(
      "Troca: leitura de comprovante e peça culminou em troca registrada e vale para cliente identificado.",
    );
    const prefix = "13261112345678000190550010000000931000000001".slice(0, 43);
    let sum = 0;
    for (let j = 42, k = 2; j >= 0; j--, k = k === 9 ? 2 : k + 1)
      sum += Number(prefix[j]) * k;
    const key = prefix + (sum % 11 < 2 ? 0 : 11 - (sum % 11));
    const number = String(Number(key.slice(25, 34)));
    const date = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Manaus",
    }).format(new Date());
    const expiry = new Date(Date.now() + 10 * 86400000)
      .toISOString()
      .slice(0, 10);
    const xml =
      '<nfeProc><NFe><infNFe Id="NFe' +
      key +
      '"><ide><mod>55</mod><tpNF>1</tpNF><tpAmb>1</tpAmb><nNF>' +
      number +
      "</nNF><serie>1</serie><dhEmi>" +
      date +
      'T12:00:00-04:00</dhEmi></ide><emit><CNPJ>12345678000190</CNPJ><xNome>Fornecedor QA</xNome></emit><det nItem="1"><prod><cProd>QA-LOTE</cProd><xProd>Suplemento QA</xProd><cEAN>96385074</cEAN><NCM>21069090</NCM><uCom>UN</uCom><qCom>3</qCom><vUnCom>10</vUnCom><vProd>30</vProd><rastro><nLote>QA-1</nLote><qLote>3</qLote><dVal>' +
      expiry +
      "</dVal></rastro></prod></det><total><ICMSTot><vProd>30</vProd><vFrete>0</vFrete><vNF>30</vNF></ICMSTot></total><cobr><dup><dVenc>" +
      date +
      "</dVenc><vDup>30</vDup></dup></cobr></infNFe></NFe><protNFe><cStat>100</cStat><chNFe>" +
      key +
      "</chNFe></protNFe></nfeProc>";
    await url("/dashboard/catalogo/importar");
    await page
      .locator("input[type=file]")
      .setInputFiles({
        name: "amostra.xml",
        mimeType: "application/xml",
        buffer: Buffer.from(xml),
      });
    await page.getByRole("button", { name: "Ler arquivo" }).click();
    const item = page.locator("article").first();
    await item.waitFor();
    await page.getByLabel("Coleção dos novos produtos").selectOption(col);
    await page.getByLabel("Linha dos novos produtos").selectOption(line);
    await item.getByLabel("Categoria do item 1").selectOption(cat);
    await item.getByLabel("Tipo de cadastro").selectOption("simple");
    await item.getByLabel("Preço de venda dos novos produtos").fill("25");
    assert.equal(
      await item.getByLabel("Validade", { exact: true }).inputValue(),
      expiry,
    );
    await page.getByLabel(/Conferi os produtos recebidos/).check();
    await page.getByRole("button", { name: "Confirmar entrada" }).click();
    await page.getByRole("link", { name: /Conferir custos/ }).click();
    await page
      .getByText("Etiquetas e custos desta entrada", { exact: true })
      .click();
    assert.equal(
      await page
        .getByLabel(/Cópias de/)
        .first()
        .inputValue(),
      "3",
    );
    await page
      .getByRole("button", { name: "Imprimir etiquetas desta entrada" })
      .click();
    await page.waitForFunction(() => window.__printed === true);
    await page.getByText("Conta a pagar desta nota", { exact: true }).click();
    assert.equal(await page.getByLabel(/Vencimento 1/).inputValue(), date);
    await page.getByRole("button", { name: "Confirmar conta a pagar" }).click();
    await page.getByText(/Conta vinculada à nota/).waitFor();
    console.log(
      "Recebimento XML: lote e vencimento importados, 3 etiquetas em fila de navegador simulada, conta a pagar vinculada e confirmada.",
    );
    const supplement = await get("/api/catalog/variants/lookup?code=96385074");
    assert.equal(supplement.lots[0].quantity, 3);
    await post("/api/customers/" + cust.id + "/addresses", {
      street: "Rua Um",
      number: "10",
      district: "Centro",
      city: "Manaus",
      state: "AM",
      zipCode: "69000000",
      isDefault: true,
    });
    await url("/dashboard/vendas");
    scan = page.getByPlaceholder(/Leia o código de barras/);
    await scan.fill("96385074");
    await scan.press("Enter");
    await page.getByText(/retirar primeiro do lote/).waitFor();
    await page.getByLabel(/Pedido online/).check();
    const customerSelect = page.getByLabel("Selecionar cliente");
    await page
      .getByLabel("Buscar cliente por nome ou telefone")
      .fill(cust.fullName);
    await customerSelect.selectOption(cust.id);
    await page.getByLabel("Usar endereço salvo").selectOption({ index: 1 });
    await page.getByLabel("Destinatário").fill("Pessoa Teste");
    await page.getByLabel("Frete", { exact: true }).fill("500");
    await page.getByLabel("Nome para guardar atendimento").fill("Entrega QA");
    await page.getByRole("button", { name: "Guardar atendimento" }).click();
    await page.reload();
    await page.getByRole("button", { name: "Retomar Entrega QA" }).click();
    await page.getByText(/Atendimento retomado/).waitFor();
    assert.equal(
      await page.getByLabel("Destinatário").inputValue(),
      "Pessoa Teste",
    );
    assert.equal(
      await page.getByLabel("Rua", { exact: true }).inputValue(),
      "Rua Um",
    );
    await page.getByRole("button", { name: "Débito rápido" }).click();
    let make = page.waitForResponse(
      (r) => r.url().endsWith("/api/orders") && r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Registrar pedido para entrega" })
      .click();
    const delivery = await (await make).json();
    assert.equal(Number(delivery.total), 30);
    for (const status of [
      "PICKING",
      "PACKED",
      "SHIPPED",
      "IN_TRANSIT",
      "OUT_FOR_DELIVERY",
    ])
      assert.equal(
        (
          await api.patch("/api/orders/" + delivery.id, { data: { status } })
        ).status(),
        200,
      );
    await url("/dashboard/vendas/" + delivery.id);
    await page.getByText("Ficha de entrega", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Entregue", exact: true }).click();
    await page.getByLabel("Forma recebida").selectOption("CREDIT");
    const deliveryAck = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/orders/" + delivery.id) &&
        r.request().method() === "PATCH",
    );
    await page
      .getByRole("button", { name: "Confirmar valor recebido e entrega" })
      .click();
    const deliveryResponse = await deliveryAck;
    assert.equal(deliveryResponse.status(), 200, await deliveryResponse.text());
    await page.getByText("Entregue", { exact: true }).first().waitFor();
    assert.equal(
      (await get("/api/orders/" + delivery.id)).payments[0].method,
      "CREDIT",
    );
    await url("/dashboard/estoque/lotes");
    await page.getByText(/Suplemento QA · lote QA-1/).click();
    await page.getByRole("link", { name: "Abrir pedido" }).waitFor();
    assert.match(await page.locator("details").innerText(), /2 UN/);
    console.log(
      "Entrega: endereço salvo, frete, retomada, baixa em crédito e rastreio do lote no pedido conferidos.",
    );
    await url("/dashboard/vendas");
    await page.getByRole("link", { name: "Fechar caixa" }).click();
    for (const [kind, action, amount] of [["Suprimento", "suprimento", "40"], ["Sangria", "sangria", "15"]]) {
      await page.getByRole("button", { name: kind, exact: true }).click();
      await page.getByLabel("Valor do movimento").fill(amount);
      await page.getByLabel("Motivo do movimento").fill("Teste de " + action);
      if (kind === "Suprimento") {
        // O servidor conclui a operação, mas a resposta não chega ao caixa da operadora.
        await page.route("**/api/financial/closing", async route => {
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          await route.abort("failed");
        }, { times: 1 });
        await page.getByRole("button", { name: "Confirmar " + action }).click();
        await page.locator("#movimentos").getByRole("alert").waitFor();
        await page.reload();
        await page.getByRole("button", { name: "Retomar movimento" }).click();
        await page.getByRole("button", { name: "Retomar movimento" }).waitFor({ state: "hidden" });
      } else {
        await page.getByRole("button", { name: "Confirmar " + action }).click();
      }
      await page.getByRole("listitem").filter({ hasText: "Teste de " + action }).waitFor();
    }
    const secondTill = await c.newPage();
    await secondTill.goto("/dashboard/vendas/caixa");
    await secondTill.getByRole("button", { name: "Sangria", exact: true }).click();
    await secondTill.getByLabel("Valor do movimento").fill("1");
    await secondTill.getByLabel("Motivo do movimento").fill("Tentativa em aba desatualizada");
    for (const [m, val] of Object.entries({
      Dinheiro: 105,
      Pix: 210,
      Débito: 0,
      Crédito: 30,
    }))
      await page
        .getByLabel("Conferido em " + m, { exact: true })
        .fill(String(val));
    await page.getByRole("button", { name: "Confirmar fechamento" }).click();
    await page.getByText("Fechamento registrado.", { exact: true }).waitFor();
    await secondTill.getByRole("button", { name: "Confirmar sangria" }).click();
    await secondTill.getByRole("alert").filter({ hasText: "não está aberto" }).waitFor();
    await secondTill.close();
    await page.getByRole("link", { name: "Voltar para Vendas" }).click();
    await page.getByRole("link", { name: "Consultar caixa fechado" }).waitFor();
    await url("/dashboard/financeiro/fechamento");
    await page.waitForURL("**/dashboard/vendas/caixa");
    await page.getByRole("heading", { name: "Caixa fechado" }).waitFor();
    assert.equal(await page.getByLabel("Fundo inicial em dinheiro").count(), 0);
    await page.getByRole("button", { name: "Reabrir caixa" }).click();
    await page.waitForURL("**/dashboard/vendas");
    await page.getByRole("heading", { name: "Nova venda", exact: true }).waitFor();
    await page.getByRole("link", { name: "Fechar caixa" }).click();
    await page.getByText(/Fundo inicial em dinheiro:.*80,00/).waitFor();
    await page.getByText("Fechamentos anteriores do dia").click();
    await page.getByText(/Dinheiro · Esperado.*105,00 · Conferido.*105,00/).waitFor();
    for (const [method, value] of Object.entries({ Dinheiro: 105, Pix: 210, Débito: 0, Crédito: 30 })) {
      await page.getByLabel("Conferido em " + method, { exact: true }).fill(String(value));
    }
    await page.getByRole("button", { name: "Confirmar fechamento" }).click();
    await page.getByRole("heading", { name: "Caixa fechado" }).waitFor();
    assert.equal(await page.getByLabel("Conferido em Dinheiro", { exact: true }).inputValue(), "105");
    console.log("Fechamento diário por pagamento concluído.");
    await url("/dashboard");
    await page.getByRole("heading", { name: "Visão geral", exact: true }).waitFor();
    const shortcuts = page.getByRole("navigation", { name: "Atalhos do dia a dia" }).getByRole("link");
    await shortcuts.last().waitFor();
    assert.deepEqual(await shortcuts.allTextContents(), ["Receber mercadorias", "Cadastrar produto", "Movimentar estoque", "Nova venda"]);
    assert.deepEqual(await shortcuts.evaluateAll(links => links.map(link => link.pathname)), [
      "/dashboard/catalogo/importar", "/dashboard/catalogo/novo", "/dashboard/estoque/movimentar", "/dashboard/vendas",
    ]);
    const initialViewport = page.viewportSize();
    const styles = await shortcuts.evaluateAll(links => links.map(link => {
      const style = getComputedStyle(link);
      return [style.backgroundColor, style.color, style.fontSize, style.fontWeight];
    }));
    for (const style of styles) assert.deepEqual(style, styles[3]);
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 900 });
      for (const link of await shortcuts.all()) {
        const fits = await link.evaluate(element => {
          const label = document.createRange();
          label.selectNodeContents(element.lastChild);
          const lines = label.getClientRects();
          const button = element.getBoundingClientRect();
          return lines.length === 1 && lines[0].left >= button.left && lines[0].right <= button.right;
        });
        assert.ok(fits, "O nome do atalho deve caber inteiro em uma linha.");
      }
      const boxes = await shortcuts.evaluateAll(links => links.map(link => link.getBoundingClientRect().toJSON()));
      for (const box of boxes) {
        assert.equal(box.height, boxes[3].height);
        assert.equal(box.width, boxes[3].width);
        assert.ok(box.x >= 0 && box.right <= width);
        if (width === 1440) assert.equal(box.y, boxes[3].y);
      }
    }
    await page.setViewportSize(initialViewport);
    assert.equal(await page.getByRole("button", { name: "Atualizar pendências" }).count(), 0);
    await page.getByRole("link", { name: "Pendências", exact: true }).click();
    await page.getByRole("heading", { name: "Pendências de hoje" }).waitFor();
    await page.getByText(/Entregas a receber \(/).waitFor();
    const refreshPending = page.getByRole("button", { name: "Atualizar pendências" });
    const [refreshed] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/dashboard/pending")),
      refreshPending.click(),
    ]);
    assert.equal(refreshed.status(), 200);
    await page.getByText(/Lotes vencidos ou a vencer em 30 dias/).click();
    await page.getByRole("link", { name: /lote QA-1/ }).click();
    await page.getByText(/validade.*2 UN/).waitFor();
    await url("/dashboard/estoque/contagem");
    await page.getByRole("button", { name: "Abrir contagem da loja" }).click();
    await page.getByLabel("Ler EAN ou SKU").fill(v.sku);
    await page.getByLabel("Quantidade lida").fill("7");
    await page.getByRole("button", { name: "Somar leitura" }).click();
    await page.getByText(/contado 7/).waitFor();
    await page.getByLabel(/autorizo considerar zero/).check();
    await page.getByRole("button", { name: "Encerrar para revisão" }).click();
    const apply = page.getByRole("button", { name: /Aprovar ajustes/ });
    await apply.waitFor();
    page.once("dialog", (dialog) => dialog.accept());
    await apply.click();
    await page.getByText(/Ajustes aplicados/).waitFor();
    console.log("Inventário: leitura, revisão e ajuste explícito.");
    await url("/dashboard/compras/reposicao");
    await page.getByText("Sugestões por SKU").waitFor();
    const choices = page.getByLabel(/^Fornecedor de /);
    await choices.first().waitFor();
    await choices.first().selectOption({ index: 1 });
    await page
      .getByLabel(/^Encomendar /)
      .first()
      .fill("5");
    await page.getByRole("button", { name: "Criar rascunho" }).first().click();
    await page.getByRole("button", { name: "Marcar encomendado" }).click();
    await page
      .getByText(/Encomendado/)
      .first()
      .waitFor();
    console.log(
      "Reposição: seleção de fornecedor, rascunho e encomenda interna.",
    );
    await url("/dashboard/crm");
    await page
      .getByRole("button", { name: "Preparar pós-venda com consentimento" })
      .click();
    await page
      .getByText("Pós-venda com consentimento", { exact: true })
      .waitFor();
    console.log("CRM: modelo preparado pelo painel sem enviar mensagem.");
    await url("/dashboard/pendencias");
    await page.getByRole("heading", { name: "Pendências de hoje" }).waitFor();
    await page.getByText(/Contas vencidas ou vencendo hoje/).click();
    await page
      .getByRole("link", { name: /Fornecedor QA/ })
      .first()
      .click();
    await page.waitForURL(/entryId=/);
    console.log("Pendências: filtro direto no lançamento financeiro.");
    const maintenance = await api.get("/api/maintenance", {
      headers: { authorization: "Bearer " + process.env.CRON_SECRET },
    });
    assert.equal(maintenance.status(), 200);
    await url("/dashboard/pendencias");
    await page.getByText(/Manutenção em/).waitFor();
    console.log("Manutenção: execução local e estado na página de pendências conferidos.");

    await post("/api/catalog/sizes", {name:"GG",code:"GG",sortOrder:20});
    await url("/dashboard/catalogo/novo");
    await page.getByPlaceholder("Ex.: CJ LEG MAYA").fill("Grade QA");
    await page.locator("select").filter({has:page.locator("option",{hasText:"Teste"})}).filter({has:page.locator('option[value="'+cat+'"]')}).selectOption(cat);
    await page.locator("input[inputmode=decimal]").fill("1000");
    await page.getByRole("button",{name:"Próximo: variantes"}).click();
    const choose = (name) => page.getByRole("button",{name,exact:true}).click();
    const cells = color => page.getByRole("row").filter({has:page.getByRole("cell",{name:color,exact:true})}).getByRole("spinbutton");
    await choose("Preto"); await choose("M"); await choose("GG");
    await cells("Preto").nth(0).fill("3"); await cells("Preto").nth(1).fill("2");
    await choose("Oliva");
    assert.deepEqual(await cells("Preto").evaluateAll(els=>els.map(e=>e.value)),["3","2"]);
    assert.deepEqual(await cells("Oliva").evaluateAll(els=>els.map(e=>e.value)),["0","0"]);
    await cells("Oliva").nth(0).fill("1");
    await choose("Oliva"); await choose("Oliva");
    assert.equal(await cells("Oliva").nth(0).inputValue(),"0");
    await page.getByRole("button",{name:"Nova cor",exact:true}).click();
    await page.locator("input:focus").fill("Céu QA");
    await choose("Salvar");
    await cells("Céu QA").first().waitFor();
    assert.deepEqual(await cells("Céu QA").evaluateAll(els=>els.map(e=>e.value)),["0","0"]);
    const saveGrid=page.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/api/catalog/batch-import"));
    await page.getByRole("button",{name:/Cadastrar produto \(6 SKUs\)/}).click();
    const gridResponse=await saveGrid;
    assert.equal(gridResponse.status(),201);
    const grid=(await gridResponse.json()).results[0];
    const stock=(await get("/api/catalog/variants?productId="+grid.productId)).data;
    assert.equal(stock.length,6);
    for(const v of stock){
      const expected=v.color.name==="Preto"?(v.size.name==="M"?3:2):0;
      assert.equal(v.stockPositions.reduce((sum,p)=>sum+p.quantity,0),expected);
    }
    console.log("Grade: cores adicionais zeradas, tamanhos mantidos, estoque inicial conferido por variação.");
    const closedCash = await get("/api/financial/closing");
    assert.equal((await api.put("/api/financial/closing", { data:{ day:closedCash.day, closingId:closedCash.saved.id } })).status(),201);
    const price = await api.put("/api/catalog/products/"+v.product.id,{data:{basePrice:369.91}});
    assert.equal(price.status(),200,await price.text());
    const splitOrder = await post("/api/orders",{channel:"STORE",customerId:cust.id,items:[{variantId:v.id,quantity:1}],
      discount:18.5,payments:[{method:"CREDIT",installments:2,amount:221.41},{method:"DEBIT",amount:130}]});
    await url("/dashboard/vendas/historico?aba=vendas");
    await page.getByText(splitOrder.code,{exact:true}).click({button:"right"});
    await page.getByRole("menuitem",{name:"Ajustar pagamento"}).click();
    const dialog=page.getByRole("dialog",{name:"Ajustar pagamento"});
    const debit = splitOrder.payments.find(p => p.method === "DEBIT");
    await dialog.getByLabel("Recebimento",{exact:true}).selectOption(debit.id);
    await dialog.getByLabel("Forma de pagamento",{exact:true}).selectOption("PIX");
    await dialog.getByLabel("Desconto neste recebimento").fill("10");
    await dialog.getByLabel("Motivo do ajuste").fill("Desconto combinado no Pix");
    await dialog.getByText("R$ 117,00",{exact:true}).waitFor();
    await dialog.getByText(/Crédito em 2x: R\$\s*221,41/).waitFor();
    await dialog.getByText("R$ 338,41",{exact:true}).waitFor();
    await dialog.getByRole("button",{name:"Confirmar ajuste"}).click();
    await dialog.waitFor({state:"hidden"});
    await page.getByText(splitOrder.code,{exact:true}).click();
    await page.getByRole("button",{name:"Reimprimir comprovante"}).click();
    const copy=page.locator("#print-root");
    await copy.waitFor({state:"visible"});
    const receiptText=(await copy.innerText()).replaceAll("\u00a0"," ");
    for (const text of ["2ª VIA","117,00","221,41","31,50","338,41"]) assert.ok(receiptText.includes(text),receiptText);
    console.log("Pagamento dividido: troca para Pix, desconto somente na parcela e segunda via atualizada.");
  } catch (e) {
    if (page)
      console.log(
        "ÚLTIMA TELA:",
        (
          await page
            .locator("body")
            .innerText()
            .catch(() => "")
        ).slice(-1450),
      );
    throw e;
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
