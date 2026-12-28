import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { POST as batchImport } from "@/app/api/catalog/batch-import/route";
import { GET as lookup } from "@/app/api/catalog/variants/lookup/route";
import { PUT as updateVariant } from "@/app/api/catalog/variants/[id]/route";
import { POST as generateBarcodes } from "@/app/api/catalog/products/[id]/barcodes/route";
import { isValidEan13 } from "@/lib/barcode";
import { createFixture, request, resetDatabase } from "./fixtures";

let fixture: Awaited<ReturnType<typeof createFixture>>;

beforeEach(async () => {
  await resetDatabase();
  fixture = await createFixture();
});
afterAll(() => prisma.$disconnect());

describe("cadastro de produto em lote", () => {
  it("exige o EAN de fábrica no simples e encontra a unidade pelo leitor do PDV",async()=>{
    const input={collectionId:fixture.product.collectionId,lineId:fixture.product.lineId,locationId:fixture.location.id,simple:true};
    const row={code:"CHA-QA",internalDescription:"Chá QA",categoryId:fixture.product.categoryId,quantity:3,costUnit:5};
    const create=(barcode:string,code=row.code)=>batchImport(request("POST","/api/catalog/batch-import",fixture.token,{...input,rows:[{...row,code,barcode}]}));
    for(const invalid of ["","00000018","EAN00000017"]) expect((await create(invalid)).status).toBeGreaterThanOrEqual(400);
    const response=await create("00000017");
    expect(response.status).toBe(201);
    const {results}=await response.json();
    expect(results[0].variants[0].barcode).toBe("00000017");
    expect((await create("00000017","OUTRO-SKU")).status).toBeGreaterThanOrEqual(400);
    const scan=await lookup(request("GET","/api/catalog/variants/lookup?code=00000017",fixture.token));
    expect(await scan.json()).toMatchObject({sku:"CHA-QA",barcode:"00000017"});
    await prisma.productVariant.update({where:{id:fixture.variant.id},data:{sku:"ROUPA-00000017"}});
    const skuScan=await lookup(request("GET","/api/catalog/variants/lookup?code=ROUPA-00000017",fixture.token));
    expect(await skuScan.json()).toMatchObject({id:fixture.variant.id});
    expect((await generateBarcodes(request("POST","/api/catalog/products/x/barcodes",fixture.token),{params:Promise.resolve({id:results[0].productId})})).status).toBeGreaterThanOrEqual(400);
    const id=results[0].variants[0].id;
    const change=(barcode:string)=>updateVariant(request("PUT",`/api/catalog/variants/${id}`,fixture.token,{barcode}),{params:Promise.resolve({id})});
    expect((await change("00000018")).status).toBeGreaterThanOrEqual(400);
    expect((await change("4006381333931")).status).toBe(200);
    expect((await lookup(request("GET","/api/catalog/variants/lookup?code=00000017",fixture.token))).status).toBe(404);
    const corrected=await lookup(request("GET","/api/catalog/variants/lookup?code=4006381333931",fixture.token));
    expect(await corrected.json()).toMatchObject({id,sku:"CHA-QA"});
  });
  it("devolve o preço de venda para as etiquetas geradas", async () => {
    const color = await prisma.color.findFirstOrThrow();
    const size = await prisma.size.findFirstOrThrow();
    const response = await batchImport(request("POST", "/api/catalog/batch-import", fixture.token, {
      collectionId: fixture.product.collectionId,
      lineId: fixture.product.lineId,
      locationId: fixture.location.id,
      rows: [{
        code: "VESTIDO-PRET-M", internalDescription: "Vestido Midi", colorId: color.id, sizeId: size.id,
        categoryId: fixture.product.categoryId, quantity: 2, costUnit: 70, priceSuggestion: "189,90",
      }],
    }));

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.results).toHaveLength(1);
    expect(body.results[0]).toMatchObject({ productName: "VESTIDO MIDI", basePrice: 189.9 });
    expect(body.results[0].variants[0]).toMatchObject({ sku: "VESTIDO-PRET-M", quantity: 2 });
    expect(isValidEan13(body.results[0].variants[0].barcode)).toBe(true);
  });
});
