import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "@/lib/zod";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { createAuditLogTx, getClientIp } from "@/lib/audit";
import { ConflictError, ForbiddenError, handleApiError, ValidationError } from "@/lib/errors";
import { runIdempotent } from "@/services/idempotency-service";
import { generateUniqueBarcode } from "@/services/internal-barcode";
import { lockStockPositions } from "@/services/stock-lock";

const id = z.string().min(1).max(100);
const entrySchema = z.object({
  productId: id, locationId: id, quantity: z.number().int().positive().max(2147483647),
  color: z.union([z.object({id}), z.object({name:z.string().trim().min(1).max(60),hexValue:z.string().regex(/^#[0-9a-f]{6}$/i)})]),
  size: z.union([z.object({id}), z.object({name:z.string().trim().min(1).max(10)})]),
  notes: z.string().trim().max(500).optional(),
});
const digest = (s:string) => createHash("sha256").update(s).digest("hex");

export async function POST(request: NextRequest) {
  try {
    const session = await requirePermission(request,"inventory","write");
    if (!can(session.role,"catalog","write")) throw new ForbiddenError();
    const input = entrySchema.parse(await request.json());
    const key = request.headers.get("Idempotency-Key");
    if (!key) throw new ValidationError("Falta o identificador da entrada.");
    const result = await runIdempotent(session.sub,"variant-entry",key,input,async tx=>{
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${input.productId} FOR UPDATE`;
      const product = await tx.product.findFirst({where:{id:input.productId,isActive:true,deletedAt:null}});
      if (!product || product.simple) throw new ValidationError("Escolha um produto ativo com grade.");
      const store = await tx.location.findFirst({where:{id:input.locationId,type:"STORE",isActive:true,deletedAt:null}});
      if (!store) throw new ValidationError("Escolha a loja ativa.");

      const colorInput=input.color, sizeInput=input.size;
      const color = "id" in colorInput ? await tx.color.findUnique({where:{id:colorInput.id}}) :
        await tx.color.findFirst({where:{name:{equals:colorInput.name,mode:"insensitive"}}}) ??
        await tx.color.upsert({where:{code:"C-"+digest(colorInput.name.toUpperCase()).slice(0,8)},update:{},
          create:{code:"C-"+digest(colorInput.name.toUpperCase()).slice(0,8),name:colorInput.name,hexValue:colorInput.hexValue}});
      const size = "id" in sizeInput ? await tx.size.findUnique({where:{id:sizeInput.id}}) :
        await tx.size.findFirst({where:{name:{equals:sizeInput.name,mode:"insensitive"}}}) ??
        await tx.size.upsert({where:{code:"T-"+digest(sizeInput.name.toUpperCase()).slice(0,8)},update:{},
          create:{code:"T-"+digest(sizeInput.name.toUpperCase()).slice(0,8),name:sizeInput.name,sortOrder:99}});
      if (!color?.isActive || !size?.isActive) throw new ValidationError("Confira se a cor e o tamanho estão ativos.");
      const dims={productId:product.id,colorId:color.id,sizeId:size.id};
      const previous=await tx.productVariant.findUnique({where:{productId_colorId_sizeId:dims}});
      if(previous && (!previous.isActive || previous.deletedAt)) throw new ConflictError("Esta variação está arquivada ou inativa.");
      let variant=previous;
      if(!variant){
        const suffix=digest(JSON.stringify([product.id,color.id,size.id]));
        const base=[product.code,color.code,size.code].join("-");
        const sku=await tx.productVariant.count({where:{sku:base}}) ? base+"-"+suffix.slice(0,8) : base;
        const barcode=await generateUniqueBarcode(tx,String(parseInt(suffix.slice(0,9),16)),0);
        variant=await tx.productVariant.create({data:{...dims,sku,barcode}});
      }
      const positionKey={variantId:variant.id,locationId:store.id};
      await lockStockPositions(tx,[positionKey]);
      const stock=await tx.stockPosition.upsert({where:{variantId_locationId:positionKey},
        create:{...positionKey,quantity:input.quantity},update:{quantity:{increment:input.quantity}}});
      const movement=await tx.stockMovement.create({data:{variantId:variant.id,toLocationId:store.id,
        quantity:input.quantity,reason:"ADJUSTMENT",notes:input.notes || "Entrada de variação pela gestão de estoque."}});
      const ctx={session,ipAddress:getClientIp(request)};
      if(!previous) await createAuditLogTx(tx,ctx,"CREATE","ProductVariant",variant.id,{...dims,sku:variant.sku});
      await createAuditLogTx(tx,ctx,"CREATE","StockMovement",movement.id,{...positionKey,quantity:input.quantity,reason:"ADJUSTMENT"});
      return {sku:variant.sku,created:!previous,balance:stock.quantity,received:input.quantity};
    });
    return NextResponse.json(result);
  }catch(error){return handleApiError(error,request);}
}
