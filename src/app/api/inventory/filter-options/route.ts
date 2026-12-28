import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function GET(request:NextRequest){
  try{
    await requirePermission(request,"inventory","read");
    const usedInGrade={some:{deletedAt:null,product:{deletedAt:null,simple:false,category:{stockGroup:{not:"SUPPLEMENT" as const}}}}};
    const [rows,colors,sizes]=await Promise.all([prisma.productVariant.findMany({
      where:{deletedAt:null,flavor:{not:null},product:{deletedAt:null,category:{stockGroup:"SUPPLEMENT"}}},
      distinct:["flavor"],orderBy:{flavor:"asc"},select:{flavor:true},
    }),prisma.color.findMany({where:{isActive:true,variants:usedInGrade},select:{id:true,name:true},orderBy:{name:"asc"}}),
      prisma.size.findMany({where:{isActive:true,variants:usedInGrade},select:{id:true,name:true},orderBy:[{sortOrder:"asc"},{name:"asc"}]})]);
    const flavors=[...new Set(rows.map(r=>r.flavor!.toLocaleLowerCase("pt-BR")))];
    return NextResponse.json({colors,sizes,flavors:flavors.map(name=>({id:name,name:name[0].toLocaleUpperCase("pt-BR")+name.slice(1)}))},{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){return handleApiError(error,request);}
}
