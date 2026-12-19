import { beforeEach, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { GET } from "@/app/api/inventory/stock/route";
import { lowStockCount } from "@/services/stock-query-service";
import { GET as grid } from "@/app/api/inventory/product-grid/[id]/route";
import { createFixture, request, resetDatabase } from "./fixtures";

let f: Awaited<ReturnType<typeof createFixture>>;
beforeEach(async()=>{await resetDatabase();f=await createFixture();});
const list=async(query:string)=>{
  const response=await GET(request("GET","/api/inventory/stock?"+query,f.token));
  expect(response.status).toBe(200);
  return await response.json() as {total:number;totalPages:number;summary:{models:number;positions:number;physical:number;reserved:number;available:number};products:{id:string;available:number}[];data:{id:string;available:number;variant:{sku:string}}[]};
};

it("separa o grupo da categoria do tipo de cadastro e aplica os filtros ao saldo disponível",async()=>{
  await prisma.category.update({where:{id:f.product.categoryId},data:{stockGroup:"APPAREL"}});
  const cat=await prisma.category.create({data:{code:"SUP",name:"Nutrição",slug:"nutricao",stockGroup:"SUPPLEMENT"}});
  for(const [i,simple] of [false,true,true].entries()){
    const product=await prisma.product.create({data:{code:"SUP-"+i,name:"Suplemento "+i,simple,
      categoryId:cat.id,collectionId:f.product.collectionId,lineId:f.product.lineId,costPrice:2,basePrice:5,markup:2.5,technology:[]}});
    const variant=await prisma.productVariant.create({data:{productId:product.id,sku:"SUP-"+i,colorId:f.variant.colorId,sizeId:f.variant.sizeId,flavor:i===0?"Morango":null,barcode:i===1?"00000017":null}});
    await prisma.stockPosition.create({data:{variantId:variant.id,locationId:f.location.id,
      quantity:[4,1,3][i],reservedQty:[2,1,0][i],minStock:2,safetyStock:3}});
  }
  expect((await list("group=APPAREL")).total).toBe(1);
  expect((await list("group=SUPPLEMENT")).total).toBe(3);
  const grouped=await list("view=products&sort=lowest&group=SUPPLEMENT&limit=1");
  expect(grouped.products).toHaveLength(1);
  expect(grouped.products[0].available).toBe(0);
  expect(grouped.summary).toEqual({positions:3,models:3,physical:8,reserved:3,available:5});
  expect((await list("group=SUPPLEMENT&flavor=morango")).data[0].variant.sku).toBe("SUP-0");
  expect((await list("group=SUPPLEMENT&kind=grade")).data[0].variant.sku).toBe("SUP-0");
  expect((await list("group=SUPPLEMENT&kind=simple")).total).toBe(2);
  expect((await list(`group=SUPPLEMENT&categoryId=${cat.id}&colorId=${f.variant.colorId}&sizeId=${f.variant.sizeId}&status=available`)).total).toBe(2);
  expect((await list("status=empty&search=00000017")).data[0].available).toBe(0);
  expect((await list("status=reserved")).total).toBe(2);
  expect((await list("status=attention")).data.map(p=>p.variant.sku)).toEqual(["SUP-2"]);
  expect((await list("status=ok")).total).toBe(1);
  expect((await list("belowMin=true")).total).toBe(2);
  expect((await list("status=low")).total).toBe(await lowStockCount(f.location.id));
  expect((await list("search=%25")).total).toBe(0);
  expect((await list("group=APPAREL&kind=simple")).total).toBe(0);
  expect((await GET(request("GET","/api/inventory/stock?status=errado",f.token))).status).toBe(400);
});

it("mantém a ordenação e o total em páginas de 20, 50 e 100 posições",async()=>{
  const n=104;
  await prisma.size.createMany({data:Array.from({length:n},(_,i)=>({id:"size-"+i,code:"QA-"+i,name:"T"+i,sortOrder:i}))});
  await prisma.productVariant.createMany({data:Array.from({length:n},(_,i)=>({id:"var-"+i,sku:"PAG-"+i,productId:f.product.id,colorId:f.variant.colorId,sizeId:"size-"+i}))});
  await prisma.stockPosition.createMany({data:Array.from({length:n},(_,i)=>({variantId:"var-"+i,locationId:f.location.id,quantity:1,updatedAt:new Date("2026-01-01T12:00:00Z")}))});
  for(const limit of [20,50,100]){
    const first=await list(`limit=${limit}&search=PAG-&status=available`);
    const next=await list(`page=2&limit=${limit}&search=PAG-&status=available`);
    expect(first.total).toBe(n);expect(first.totalPages).toBe(Math.ceil(n/limit));
    expect(first.data).toHaveLength(limit);expect(next.data).toHaveLength(Math.min(limit,n-limit));
    const ids=[...first.data,...next.data].map(pos=>pos.id);
    expect(new Set(ids).size).toBe(ids.length);
  }
  expect((await list("status=last&view=products")).products).toEqual([expect.objectContaining({id:f.product.id,available:104})]);
  expect((await list("limit=20&page=3&status=last")).summary).toMatchObject({models:1,physical:104,available:104});
});

it("distingue combinações esgotadas, nunca criadas e cadastradas sem posição",async()=>{
  const color=await prisma.color.create({data:{code:"AZ",name:"Azul",hexValue:"#0000ff"}});
  const size=await prisma.size.create({data:{code:"P",name:"P",sortOrder:0}});
  await prisma.productVariant.create({data:{sku:"AZ-P",productId:f.product.id,colorId:color.id,sizeId:size.id}});
  const data=await (await grid(request("GET","/api/inventory/product-grid/"+f.product.id,f.token),{params:Promise.resolve({id:f.product.id})})).json();
  expect(data.matrix).toBe(true);
  expect(data.items).toHaveLength(2);
  expect(data.items).toContainEqual(expect.objectContaining({sku:"AZ-P",available:0,inactive:false}));
  expect(data.items).not.toContainEqual(expect.objectContaining({color:expect.objectContaining({id:color.id}),size:expect.objectContaining({id:f.variant.sizeId})}));
});
