import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { handleApiError, NotFoundError } from "@/lib/errors";

export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  try{
    await requirePermission(request,"inventory","read");
    const {id}=await params;
    const locationId=request.nextUrl.searchParams.get("locationId")||undefined;
    const p=await prisma.product.findFirst({where:{id,deletedAt:null},select:{simple:true,saleUnit:true,category:{select:{stockGroup:true}},
      variants:{orderBy:[{size:{sortOrder:"asc"}},{color:{name:"asc"}},{id:"asc"}],
        select:{sku:true,flavor:true,deletedAt:true,isActive:true,color:{select:{id:true,name:true}},size:{select:{id:true,name:true}},
          stockPositions:{where:{locationId,location:{isActive:true,deletedAt:null}},select:{quantity:true,reservedQty:true}}}}}});
    if(!p)throw new NotFoundError("Produto");
    return NextResponse.json({matrix:!p.simple && p.category.stockGroup!=="SUPPLEMENT",unit:p.saleUnit,items:p.variants.map(v=>({
      sku:v.sku,color:v.color,size:v.size,flavor:v.flavor,inactive:!!v.deletedAt || !v.isActive,available:v.stockPositions.reduce((sum,s)=>sum+s.quantity-s.reservedQty,0),
    }))},{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){return handleApiError(error,request);}
}
