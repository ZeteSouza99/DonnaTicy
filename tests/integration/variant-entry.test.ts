import { randomUUID } from "node:crypto";
import { beforeEach, expect, it } from "vitest";
import { POST } from "@/app/api/inventory/variant-entries/route";
import { prisma } from "@/lib/db";
import { isValidEan13 } from "@/lib/barcode";
import { createFixture, request, resetDatabase } from "./fixtures";

let f:Awaited<ReturnType<typeof createFixture>>;
beforeEach(async()=>{await resetDatabase();f=await createFixture();});
function input(){
  return {productId:f.product.id,locationId:f.location.id,color:{id:f.variant.colorId},size:{name:"P"},quantity:1};
}
async function receive(data:unknown,key:string=randomUUID()){
  const req=request("POST","/api/inventory/variant-entries",f.token,data);
  req.headers.set("Idempotency-Key",key);
  return POST(req);
}
it("cria Preto/P no produto existente uma vez e soma as próximas entradas no mesmo SKU",async()=>{
  const data=input(), key=randomUUID();
  const responses=await Promise.all([receive(data,key),receive(data,key)]);
  for(const response of responses)expect(response.status).toBe(200);
  const result=await responses[0].json();
  expect(result).toEqual(await responses[1].json());
  expect(result).toMatchObject({created:true,balance:1,received:1});
  const variant=await prisma.productVariant.findUniqueOrThrow({where:{sku:result.sku},include:{size:true}});
  expect(variant.productId).toBe(f.product.id);
  expect(variant.size.name).toBe("P");
  expect(isValidEan13(variant.barcode!)).toBe(true);
  expect(await prisma.product.count()).toBe(1);
  expect((await receive({...data,quantity:2},key)).status).toBe(409);
  const next=await receive({...data,size:{id:variant.sizeId},quantity:2});
  expect(await next.json()).toMatchObject({sku:result.sku,created:false,balance:3});
  expect(await prisma.stockMovement.count({where:{variantId:variant.id,reason:"ADJUSTMENT"}})).toBe(2);
  expect((await prisma.stockPosition.findFirstOrThrow({where:{variantId:f.variant.id}})).quantity).toBe(10);
});
it("duas entradas independentes na mesma nova cor geram só uma variação",async()=>{
  const body={...input(),color:{name:"Verde",hexValue:"#15803d"},size:{id:f.variant.sizeId}};
  const responses=await Promise.all([receive(body),receive(body)]);
  expect(responses.map(r=>r.status)).toEqual([200,200]);
  const results=await Promise.all(responses.map(r=>r.json()));
  expect(results[0].sku).toBe(results[1].sku);
  expect(results.map(r=>r.balance).sort()).toEqual([1,2]);
  expect(await prisma.color.count({where:{name:"Verde"}})).toBe(1);
});
it("rejeita simples, quantidade inválida, loja incorreta e variação arquivada sem movimentar",async()=>{
  expect((await receive({...input(),quantity:0})).status).toBe(400);
  expect((await receive({...input(),locationId:"ausente"})).status).toBe(400);
  await prisma.productVariant.update({where:{id:f.variant.id},data:{isActive:false}});
  expect((await receive({...input(),size:{id:f.variant.sizeId}})).status).toBe(409);
  await prisma.product.update({where:{id:f.product.id},data:{simple:true}});
  expect((await receive(input())).status).toBe(400);
  expect(await prisma.stockMovement.count()).toBe(0);
  expect(await prisma.productVariant.count()).toBe(1);
});
