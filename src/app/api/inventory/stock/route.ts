import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { stockFilterSchema, stockWhere, stockJoins } from "@/services/stock-query-service";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { getPaginationParams, paginate } from "@/lib/pagination";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission(request, "inventory", "read");
    const { searchParams } = new URL(request.url);
    const { page, limit, skip } = getPaginationParams(searchParams);
    const filters = stockFilterSchema.parse({
      ...Object.fromEntries(searchParams),
      status: searchParams.get("status") ?? (searchParams.get("belowMin")==="true" ? "low" : undefined),
    });
    const where=stockWhere(filters);
    const includeRelations = {
      variant: {
        select: {
          id: true,
          sku: true, flavor:true,
          product: { select: { id: true, code: true, name: true, simple:true, isActive:true, saleUnit:true,category:{select:{stockGroup:true}} } },
          color: { select: { name: true, hexValue: true } },
          size: { select: { name: true, code: true } },
        },
      },
      location: { select: { id: true, name: true, code: true, type: true } },
    };

    const result=await prisma.$transaction(async tx=>{
      const [summary]=await tx.$queryRaw<{models:number;positions:number;physical:number;reserved:number;available:number}[]>`
        SELECT count(DISTINCT p.id)::int AS models, count(*)::int AS positions,
          coalesce(sum(sp.quantity),0)::float8 AS physical, coalesce(sum(sp.reserved_qty),0)::float8 AS reserved,
          coalesce(sum(sp.quantity-sp.reserved_qty),0)::float8 AS available ${stockJoins} WHERE ${where}`;
      if(filters.view==="products"){
        const order=filters.sort==="lowest"?Prisma.sql`available ASC, p.name ASC, p.id ASC`:Prisma.sql`max(sp.updated_at) DESC, p.id ASC`;
        const products=await tx.$queryRaw<{id:string;name:string;unit:string;physical:number;reserved:number;available:number}[]>`
          SELECT p.id,p.name,p.sale_unit AS unit,sum(sp.quantity)::float8 AS physical,sum(sp.reserved_qty)::float8 AS reserved,
            sum(sp.quantity-sp.reserved_qty)::float8 AS available ${stockJoins} WHERE ${where}
          GROUP BY p.id ORDER BY ${order} LIMIT ${limit} OFFSET ${skip}`;
        return {...paginate([],summary.models,page,limit),products,summary};
      }
      const order=filters.sort==="lowest"?Prisma.sql`sp.quantity-sp.reserved_qty ASC,sp.id ASC`:Prisma.sql`sp.updated_at DESC,sp.id ASC`;
      const ids=await tx.$queryRaw<{id:string}[]>`SELECT sp.id ${stockJoins} WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${skip}`;
      const positions=await tx.stockPosition.findMany({where:{id:{in:ids.map(row=>row.id)}},include:includeRelations});
      const byId=new Map(positions.map(s=>[s.id,{...s,available:s.quantity-s.reservedQty}]));
      return {...paginate(ids.map(row=>byId.get(row.id)!),summary.positions,page,limit),products:[],summary};
    },{isolationLevel:"RepeatableRead"});
    return NextResponse.json(result,{headers:{"Cache-Control":"private, no-store"}});
  } catch (error) {
    return handleApiError(error);
  }
}
