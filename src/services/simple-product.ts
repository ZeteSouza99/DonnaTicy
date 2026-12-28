import type { Prisma } from "@prisma/client";

// Existing stock and sales use a variant ID. Inactive, unnamed dimensions keep
// that contract and never appear among the choices for apparel.
export async function simpleDimensions(tx: Prisma.TransactionClient) {
  const code = "__NO_GRADE__";
  const color = await tx.color.upsert({where:{code}, update:{}, create:{code,name:"",hexValue:"#FFFFFF",isActive:false}});
  const size = await tx.size.upsert({where:{code}, update:{}, create:{code,name:"",sortOrder:0,isActive:false}});
  return {colorId:color.id,sizeId:size.id};
}
