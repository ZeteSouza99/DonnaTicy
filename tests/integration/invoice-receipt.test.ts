import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { signToken } from "@/lib/auth";
import { createInvoiceDraft, confirmInvoiceReceipt, getInvoiceDraft, saveInvoiceReview } from "@/services/invoice-receipt-service";
import { advanceImportJob, createImportJob, getImportJob } from "@/services/import-job-service";
import { POST as createDraft } from "@/app/api/imports/invoices/route";
import { POST as confirmDraft } from "@/app/api/imports/invoices/[id]/route";
import { invoiceFixture, invoiceKey } from "../fixtures/invoice-document";
import { createFixture, resetDatabase, request, params } from "./fixtures";
import { generateTemplateBuffer } from "@/lib/import/spreadsheet-parser";
import { POST as previewSheet } from "@/app/api/imports/products/preview/route";
import { NextRequest } from "next/server";
import { buildInternalEan13 } from "@/lib/barcode";
import * as XLSX from "xlsx";

let fixture: Awaited<ReturnType<typeof createFixture>>;
beforeEach(async()=>{await resetDatabase();fixture=await createFixture();});
function review() {
  return {locationId:fixture.location.id,collectionId:fixture.product.collectionId,lineId:fixture.product.lineId,confirmed:true,items:[{line:1,categoryId:fixture.product.categoryId,salePrice:70,allocations:[{quantity:2,variantId:fixture.variant.id,color:"",size:""},{quantity:2,color:"Azul",size:"G"}]}]};
}

describe("entrada de NF-e atômica",()=>{
  it("aceita o EAN coincidente após conferência na unidade física e registra 24 unidades uma única vez",async()=>{
    const doc=invoiceFixture(), barcode=buildInternalEan13(42);
    doc.items[0]={...doc.items[0],quantity:1,unitPrice:100,unit:"UN",barcode};
    const job=await createInvoiceDraft(fixture.user.id,doc);
    const row={line:1,simple:true,factoryEan:barcode,pack:{factor:24,unit:"FLACONETE"},salePrice:3.99,categoryId:fixture.product.categoryId,allocations:[{quantity:24}]};
    const input={...review(),items:[row]};
    await expect(confirmInvoiceReceipt(job.id,fixture.user.id,input)).rejects.toThrow(/confirme/);
    const checked={...input,items:[{...row,verifiedUnitEan:barcode}]};
    const receipt=await confirmInvoiceReceipt(job.id,fixture.user.id,checked);
    expect(receipt).toMatchObject({totalUnits:24,variantsCreated:1});
    expect(await confirmInvoiceReceipt(job.id,fixture.user.id,checked)).toEqual(receipt);
    expect((await getInvoiceDraft(job.id,fixture.user.id)).review?.items[0].verifiedUnitEan).toBe(barcode);
  });
  it("registra 34 produtos simples e verifica os 90 itens de estoque SKU a SKU ao reenviar",async()=>{
    const doc=invoiceFixture();
    doc.items=Array.from({length:34},(_,i)=>{
      const display=i===26, box=[20,27,28,29,30].includes(i);
      return {...doc.items[0],line:i+1,code:String(i+1),description:display?"ENERGETICO XPLOD DISPLAY COM 24 FLACONETES":box?`CHÁ EXEMPLO ${i}`:`Produto exemplo ${i}`,
        quantity:display?1:2,unitPrice:display?40.25:5,total:display?40.25:10,unit:box?"CX":"UN",barcode:buildInternalEan13(i+1)};
    });
    doc.freight=0;doc.invoiceTotal=doc.productsTotal=doc.items.reduce((s,i)=>s+i.total,0);
    const input={...review(),items:doc.items.map(item=>{
      const pack={factor:item.line===27?24:1,unit:item.line===27?"FLACONETE":item.unit};
      return {line:item.line,simple:true,pack,factoryEan:item.line===27?"96385074":undefined,categoryId:fixture.product.categoryId,salePrice:10,allocations:[{quantity:item.quantity*pack.factor}]};
    })};
    const job=await createInvoiceDraft(fixture.user.id,doc);
    await saveInvoiceReview(job.id,fixture.user.id,input);
    for(const bad of ["",doc.items[26].barcode,input.items[0].factoryEan??doc.items[0].barcode]){
      const invalid={...input,items:input.items.map((r,i)=>i===26?{...r,factoryEan:bad}:r)};
      await expect(confirmInvoiceReceipt(job.id,fixture.user.id,invalid)).rejects.toThrow();
      expect(await prisma.stockMovement.count()).toBe(0);
    }
    expect(await prisma.receiptPackage.count()).toBe(0);
    const result=await confirmInvoiceReceipt(job.id,fixture.user.id,input);
    expect(result).toMatchObject({totalUnits:90,productsCreated:34,variantsCreated:34});
    expect(await confirmInvoiceReceipt(job.id,fixture.user.id,input)).toEqual(result);
    const packages=await prisma.receiptPackage.findMany({include:{variant:{include:{stockPositions:true,product:true}}}});
    expect(packages).toHaveLength(34);
    expect(new Set(packages.map(p=>p.variant.sku)).size).toBe(34);
    for(const p of packages){
      const expected=input.items[Number(p.code)-1];
      expect(p.variant.stockPositions[0].quantity).toBe(expected.allocations[0].quantity);
      expect(p.variant.product.saleUnit).toBe(expected.pack.unit);
      expect(p.variant.product.simple).toBe(true);
      expect(p.variant.barcode).toBe(expected.line===27?"96385074":doc.items[expected.line-1].barcode);
    }
  });
  it("combina cadastro simples e grade e reaproveita a embalagem apenas quando a apresentação confere",async()=>{
    const doc=invoiceFixture();
    const base=doc.items[0];
    doc.items.push({...base,line:2,code:"XP",unit:"UN",description:"DISPLAY SINTÉTICO DE ENERGÉTICO",quantity:1,unitPrice:40.25,total:40.25});
    doc.productsTotal=140.25;doc.invoiceTotal=150.25;
    const input=review();
    const simple={line:2,simple:true,factoryEan:"96385074",pack:{unit:"FLACONETE",factor:24},categoryId:fixture.product.categoryId,salePrice:5,allocations:[{quantity:24,color:"",size:""}]};
    const mixed={...input,items:[...input.items,simple]};
    const job=await createInvoiceDraft(fixture.user.id,doc);
    await saveInvoiceReview(job.id,fixture.user.id,mixed);
    expect((await getInvoiceDraft(job.id,fixture.user.id)).review?.items[1].simple).toBe(true);
    await expect(confirmInvoiceReceipt(job.id,fixture.user.id,{...mixed,items:[input.items[0],{...simple,allocations:[{quantity:24,color:"Azul",size:"M"}]}]})).rejects.toThrow(/sem grade/);
    await confirmInvoiceReceipt(job.id,fixture.user.id,mixed);
    const v=await prisma.productVariant.findFirstOrThrow({where:{product:{simple:true}},include:{product:true,color:true,size:true}});
    expect(v.product.saleUnit).toBe("FLACONETE");expect(v.color.isActive).toBe(false);expect(v.size.isActive).toBe(false);
    expect(await prisma.productVariant.count({where:{productId:v.productId}})).toBe(1);
    const next={...doc,number:"53",accessKey:invoiceKey(53),fileHash:"b".repeat(64)};
    const again=await createInvoiceDraft(fixture.user.id,next);
    expect(again.suggestions[1]).toMatchObject({variantId:v.id,pack:simple.pack});
    const before=await prisma.stockMovement.count();
    for(const changedLine of [
      {line:2,salePrice:0,simple:false,allocations:[{quantity:1,variantId:fixture.variant.id}]},
      {...simple,allocations:[{quantity:24,variantId:fixture.variant.id}]},
      {...simple,pack:{unit:"FLACONETE",factor:1},allocations:[{quantity:1,variantId:v.id}]},
    ]){
      await expect(confirmInvoiceReceipt(again.id,fixture.user.id,{...mixed,items:[input.items[0],changedLine]})).rejects.toThrow(/embalagem cadastrada/);
      expect(await prisma.stockMovement.count()).toBe(before);
      expect(await prisma.invoice.count()).toBe(1);
      expect((await prisma.stockPosition.findFirstOrThrow({where:{variantId:v.id}})).quantity).toBe(24);
    }
    await confirmInvoiceReceipt(again.id,fixture.user.id,{...mixed,items:[input.items[0],{...simple,allocations:[{quantity:24,variantId:v.id}]}]});
    const changed=await createInvoiceDraft(fixture.user.id,{...next,number:"54",accessKey:invoiceKey(54),fileHash:"c".repeat(64),items:[base,{...doc.items[1],description:"XPLOD DISPLAY 12"}]});
    expect(changed.suggestions[1]).toMatchObject({changedPackage:true});
    const newPack={...simple,pack:{unit:"FLACONETE",factor:12},allocations:[{quantity:12,variantId:v.id}]};
    await expect(confirmInvoiceReceipt(changed.id,fixture.user.id,{...mixed,items:[input.items[0],newPack]})).rejects.toThrow(/nova embalagem/);
    await confirmInvoiceReceipt(changed.id,fixture.user.id,{...mixed,items:[input.items[0],{...newPack,packageConfirmed:true}]});
    expect((await prisma.stockPosition.findFirstOrThrow({where:{variantId:v.id}})).quantity).toBe(60);
    expect(await prisma.receiptPackage.count()).toBe(2);
  });
  it("recebe as caixas de chá inteiras e divide o display XPLOD em flaconetes mantendo o total fiscal", async () => {
    const doc = invoiceFixture();
    const base = doc.items[0];
    doc.items = [
      {...base, description:"CHÁ MISTO", unit:"CX", quantity:2, unitPrice:5.68, total:11.36},
      {...base, line:2, code:"002", description:"ENERGETICO XPLOD DISPLAY COM 24 FLACONETES", unit:"UN", quantity:1, unitPrice:40.25, total:40.25},
    ];
    doc.productsTotal = doc.invoiceTotal = 51.61;
    doc.freight = 0;
    const job = await createInvoiceDraft(fixture.user.id, doc);
    const input = {...review(), items: [2,24].map((quantity, i) => ({
      line:i+1, categoryId:fixture.product.categoryId, salePrice:10, allocations:[{quantity,color:"Única",size:"U"}],
    }))};
    const display = input.items[1].allocations[0];
    display.quantity = 1;
    await expect(confirmInvoiceReceipt(job.id,fixture.user.id,input)).rejects.toThrow(/somar 24/);
    display.quantity = 24;
    expect(await confirmInvoiceReceipt(job.id,fixture.user.id,input)).toMatchObject({totalUnits:26});
    expect(await confirmInvoiceReceipt(job.id,fixture.user.id,input)).toMatchObject({totalUnits:26});
    const rows = await prisma.invoiceItem.findMany({orderBy:{quantity:"asc"}});
    expect(rows.map(r=>[r.unit,r.quantity,Number(r.totalPrice)])).toEqual([["CX",2,11.36],["UN",24,40.25]]);
    expect(Number(rows[1].unitPrice)).toBeCloseTo(40.25/24,4);
    expect((await prisma.stockMovement.aggregate({_sum:{quantity:true}}))._sum.quantity).toBe(26);
    expect((await getInvoiceDraft(job.id,fixture.user.id)).document.items[1].quantity).toBe(1);
  });
  it("usa a correção conferida e preserva a leitura original no histórico",async()=>{
    const doc={...invoiceFixture(),source:"ocr" as const};
    const job=await createInvoiceDraft(fixture.user.id,doc);
    const input=review();
    const corrected={...input,items:input.items.map(i=>({...i,code:"COD-CORRETO",description:"Descrição conferida"}))};
    await saveInvoiceReview(job.id,fixture.user.id,corrected);
    await confirmInvoiceReceipt(job.id,fixture.user.id,corrected);
    const added=await prisma.product.findFirstOrThrow({where:{id:{not:fixture.product.id}}});
    expect(added.name).toBe("Descrição conferida");
    const saved=await getInvoiceDraft(job.id,fixture.user.id);
    expect(saved.document.items[0].description).toBe("Produto Teste");
    expect(saved.review?.items[0].code).toBe("COD-CORRETO");
  });
  it("leitura e conferência salva não alteram estoque nem criam nota",async()=>{
    const first=await createInvoiceDraft(fixture.user.id,invoiceFixture());
    expect((await createInvoiceDraft(fixture.user.id,invoiceFixture())).id).toBe(first.id);
    const partial={...review(),collectionId:"",items:[{line:1,categoryId:"",salePrice:0,allocations:[{quantity:4,color:"",size:""}]}]};
    await saveInvoiceReview(first.id,fixture.user.id,partial);
    expect((await getInvoiceDraft(first.id,fixture.user.id)).review?.collectionId).toBe("");
    await expect(confirmInvoiceReceipt(first.id,fixture.user.id,partial)).rejects.toThrow();
    await saveInvoiceReview(first.id,fixture.user.id,review());
    expect((await getInvoiceDraft(first.id,fixture.user.id)).review?.items).toHaveLength(1);
    expect(await prisma.invoice.count()).toBe(0);
    expect((await prisma.stockPosition.findFirstOrThrow()).quantity).toBe(10);
    await expect(getImportJob(first.id,fixture.user.id)).rejects.toThrow();
    await expect(advanceImportJob(first.id,fixture.user.id)).rejects.toThrow();
  });
  it("cria produtos e variantes, preserva preços existentes e confirma uma única vez",async()=>{
    const job=await createInvoiceDraft(fixture.user.id,invoiceFixture());
    const results=await Promise.all([confirmInvoiceReceipt(job.id,fixture.user.id,review()),confirmInvoiceReceipt(job.id,fixture.user.id,review())]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toMatchObject({totalUnits:4,productsCreated:1,variantsCreated:1});
    expect(await prisma.invoice.count()).toBe(1);
    expect(await prisma.invoiceItem.count()).toBe(2);
    expect(await prisma.stockMovement.count()).toBe(2);
    expect(await prisma.financialEntry.count()).toBe(0);
    const old=await prisma.product.findUniqueOrThrow({where:{id:fixture.product.id}});
    expect(Number(old.basePrice)).toBe(100);expect(Number(old.costPrice)).toBe(40);
    expect((await prisma.stockPosition.findUniqueOrThrow({where:{variantId_locationId:{variantId:fixture.variant.id,locationId:fixture.location.id}}})).quantity).toBe(12);
    const added=await prisma.product.findFirstOrThrow({where:{id:{not:old.id}}});
    expect(Number(added.basePrice)).toBe(70);expect(Number(added.costPrice)).toBe(27.5);
    expect((await prisma.stockPosition.aggregate({_sum:{quantity:true}}))._sum.quantity).toBe(14);
  });
  it("a mesma chave em dois arquivos concorrentes gera somente uma entrada",async()=>{
    const first=await createInvoiceDraft(fixture.user.id,invoiceFixture());
    const second=await createInvoiceDraft(fixture.user.id,{...invoiceFixture(),source:"pdf",fileName:"outra.pdf",fileHash:"b".repeat(64)});
    const results=await Promise.allSettled([confirmInvoiceReceipt(first.id,fixture.user.id,review()),confirmInvoiceReceipt(second.id,fixture.user.id,review())]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(await prisma.invoice.count()).toBe(1);
    expect((await prisma.stockPosition.aggregate({_sum:{quantity:true}}))._sum.quantity).toBe(14);
  });
  it("falha depois de cadastrar um item desfaz nota, fornecedor, produtos e estoque",async()=>{
    const doc=invoiceFixture();
    doc.items.push({...doc.items[0],line:2,code:"002",description:"Outro produto"});doc.productsTotal=200;doc.invoiceTotal=210;
    const job=await createInvoiceDraft(fixture.user.id,doc);
    const input=review();input.items.push({...input.items[0],line:2,allocations:[{quantity:4,variantId:"missing",color:"",size:""}]});
    await expect(confirmInvoiceReceipt(job.id,fixture.user.id,input)).rejects.toThrow(/indisponível/);
    expect(await prisma.invoice.count()).toBe(0);expect(await prisma.supplier.count()).toBe(0);
    expect(await prisma.product.count()).toBe(1);expect(await prisma.stockMovement.count()).toBe(0);
    expect((await prisma.stockPosition.findFirstOrThrow()).quantity).toBe(10);
    expect((await getInvoiceDraft(job.id,fixture.user.id)).status).toBe("REVIEW");
  });
  it("recusa quantidade alterada e notas anteriores com zeros à esquerda",async()=>{
    const doc=invoiceFixture();const job=await createInvoiceDraft(fixture.user.id,doc);
    const bad=review();bad.items[0].allocations[0].quantity=3;
    await expect(confirmInvoiceReceipt(job.id,fixture.user.id,bad)).rejects.toThrow(/somar/);
    const old=await prisma.invoice.create({data:{number:"000000052",supplierName:doc.supplierName,issueDate:new Date(),productsTotal:100,invoiceTotal:100}});
    await prisma.invoiceItem.create({data:{invoiceId:old.id,variantId:fixture.variant.id,sku:fixture.variant.sku,description:"Teste",unit:"UN",quantity:4,unitPrice:25,totalPrice:100}});
    await expect(confirmInvoiceReceipt(job.id,fixture.user.id,review())).rejects.toThrow(/Já existe/);
    expect(await prisma.stockMovement.count()).toBe(0);
  });
  it("API recusa usuário sem permissão e conferência de outro usuário",async()=>{
    const doc=invoiceFixture();const job=await createInvoiceDraft(fixture.user.id,doc);
    await expect(getInvoiceDraft(job.id,"other-user")).rejects.toThrow();
    await expect(confirmInvoiceReceipt(job.id,"other-user",review())).rejects.toThrow();
    await prisma.user.update({where:{id:fixture.user.id},data:{primaryAdmin:null,role:"VIEWER"}});
    const token=await signToken({sub:fixture.user.id,email:fixture.user.email,role:"VIEWER",locationId:fixture.location.id,tokenVersion:fixture.user.tokenVersion});
    expect((await createDraft(request("POST","/api/imports/invoices",token,doc))).status).toBe(401);
    expect((await confirmDraft(request("POST",`/api/imports/invoices/${job.id}`,token,review()),params(job.id))).status).toBe(401);
    expect(await prisma.invoice.count()).toBe(0);
  });
  it("recebe duas séries do mesmo fornecedor com o mesmo número", async () => {
    for (const series of [1, 2]) {
      const document = { ...invoiceFixture(), series: String(series), accessKey: invoiceKey(52, series), fileHash: String(series).repeat(64) };
      const draft = await createInvoiceDraft(fixture.user.id, document);
      await confirmInvoiceReceipt(draft.id, fixture.user.id, review());
    }
    expect(await prisma.invoice.count({ where: { number: "52" } })).toBe(2);
  });
  it("distingue emitentes homônimos com o mesmo número e série", async () => {
    for (const [idx, issuer] of [invoiceFixture().supplierDocument, "22222222000122"].entries()) {
      const doc = { ...invoiceFixture(), supplierDocument: issuer, accessKey: invoiceKey(52, 1, issuer), fileHash: String(idx).repeat(64) };
      const draft = await createInvoiceDraft(fixture.user.id, doc);
      await confirmInvoiceReceipt(draft.id, fixture.user.id, review());
    }
    expect(await prisma.invoice.count()).toBe(2);
  });
  it("planilha não reimporta uma nota já recebida por documento",async()=>{
    const doc=invoiceFixture();const first=await createInvoiceDraft(fixture.user.id,doc);
    await confirmInvoiceReceipt(first.id,fixture.user.id,review());
    const row={invoiceNumber:"000000052",invoiceDate:"2026-10-08T12:00:00.000Z",supplierName:doc.supplierName,freight:10,productsTotal:100,invoiceTotal:110,invoiceDescription:"Teste",internalName:"Produto Teste",sku:"IMPORT-01",colorName:"Preto",sizeName:"M",categoryName:"Teste",unit:"UN",quantity:4,unitPrice:25,totalPrice:100,realCost:27.5,margin:60,costMargin:40,commercialValue:70,discount:0,icmsBase:0,icmsValue:0,ipiValue:0,icmsRate:0,ipiRate:0};
    const summary={invoicesProcessed:0,invoicesCreated:0,invoicesUpdated:0,productsCreated:0,productsUpdated:0,variantsCreated:0,variantsUpdated:0,stockEntered:0,totalUnits:0,errors:[]};
    const job=await prisma.importJob.create({data:{userId:fixture.user.id,fileName:"Repetida.xlsx",fileHash:"sheet",dryRun:false,rows:[row],total:1,summary,parseErrors:[]}});
    const result=await advanceImportJob(job.id,fixture.user.id);
    expect(result.status).toBe("FAILED");expect(result.error).toMatch(/já foi importada/);
    expect(await prisma.invoice.count()).toBe(1);
    expect((await prisma.stockPosition.aggregate({_sum:{quantity:true}}))._sum.quantity).toBe(14);
  });
  it.each(["produto","sku"])("planilha bloqueia conflito com %s simples na prévia e na confirmação",async(by)=>{
    const f=fixture;
    await prisma.collection.update({where:{id:f.product.collectionId},data:{code:"DEFAULT"}});
    await prisma.line.update({where:{id:f.product.lineId},data:{code:"DEFAULT"}});
    const doc=invoiceFixture();
    const draft=await createInvoiceDraft(f.user.id,doc);
    await confirmInvoiceReceipt(draft.id,f.user.id,{...review(),items:[{line:1,simple:true,factoryEan:"4006381333931",pack:{unit:"UN",factor:1},categoryId:f.product.categoryId,salePrice:55,allocations:[{quantity:4}]}]});
    const simple=await prisma.product.findFirstOrThrow({where:{simple:true},include:{variants:true}});
    await prisma.product.update({where:{id:simple.id},data:{name:"CHÁ QA",code:"CHA-QA"}});
    const wb=XLSX.read(generateTemplateBuffer(),{type:"buffer"});
    const sample=XLSX.utils.sheet_to_json<Record<string,unknown>>(wb.Sheets[wb.SheetNames[0]])[0];
    const rows=[{...sample,"Descrição Interna":"Grade válida",SKU:"GRADE-QA"},
      {...sample,"Descrição Interna":by==="produto"?"Chá QA":"Outro nome",SKU:by==="sku"?simple.variants[0].sku:"OUTRO-QA"}]
      .map(row=>({...row,"Valor Total Produtos":120,"Valor Total NF":120}));
    wb.Sheets[wb.SheetNames[0]]=XLSX.utils.json_to_sheet(rows);
    const file=new File([XLSX.write(wb,{type:"array",bookType:"xlsx"})],"conflito.xlsx");
    const form=new FormData();form.append("file",file);
    const preview=await previewSheet(new NextRequest("http://localhost/api/imports/products/preview",{method:"POST",body:form,headers:{authorization:`Bearer ${f.token}`}}));
    expect(await preview.json()).toMatchObject({canImport:false,errors:[{line:3,message:expect.stringMatching(/produto simples/)}]});
    const job=await createImportJob(f.user.id,file,false);
    const result=await advanceImportJob(job.id,f.user.id);
    expect(result).toMatchObject({status:"FAILED",processed:0,error:expect.stringMatching(/produto simples/)});
    expect(await prisma.productVariant.count({where:{productId:simple.id}})).toBe(1);
    expect(await prisma.productVariant.count({where:{sku:"GRADE-QA"}})).toBe(0);
    expect(await prisma.stockMovement.count()).toBe(1);
    expect((await prisma.stockPosition.findFirstOrThrow({where:{variantId:simple.variants[0].id}})).quantity).toBe(4);
  });
});
