import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { stockGroups, stockStatuses } from "@/lib/stock-filters";
import { z } from "@/lib/zod";

export const stockFilterSchema = z.object({
  flavor:z.string().trim().max(80).optional(),view:z.enum(["positions","products"]).default("positions"),
  sort:z.enum(["recent","lowest"]).default("recent"),
  group:z.enum(stockGroups).optional(), kind:z.enum(["simple","grade"]).optional(), status:z.enum(stockStatuses).optional(),
  categoryId:z.string().optional(), colorId:z.string().optional(), sizeId:z.string().optional(),
  locationId:z.string().optional(), variantId:z.string().optional(), search:z.string().trim().optional(),
});
type Filters=z.input<typeof stockFilterSchema>;

const available=Prisma.sql`sp.quantity - sp.reserved_qty`;
const low=Prisma.sql`sp.min_stock > 0 AND ${available} <= sp.min_stock`;
const safety=Prisma.sql`sp.safety_stock > 0 AND ${available} <= sp.safety_stock`;
const statusSql={
  last:Prisma.sql`${available} = 1`,
  low, empty:Prisma.sql`${available} <= 0`, available:Prisma.sql`${available} > 0`,
  reserved:Prisma.sql`sp.reserved_qty > 0`,
  attention:Prisma.sql`${available} > 0 AND NOT (${low}) AND (${safety})`,
  ok:Prisma.sql`${available} > 0 AND NOT (${low}) AND NOT (${safety})`,
};
export function stockWhere(f:Filters) {
  const terms=[Prisma.sql`p.deleted_at IS NULL AND v.deleted_at IS NULL AND l.deleted_at IS NULL AND l.is_active`];
  if(f.locationId) terms.push(Prisma.sql`sp.location_id = ${f.locationId}`);
  if(f.variantId) terms.push(Prisma.sql`sp.variant_id = ${f.variantId}`);
  if(f.categoryId) terms.push(Prisma.sql`p.category_id = ${f.categoryId}`);
  if(f.colorId) terms.push(Prisma.sql`v.color_id = ${f.colorId}`);
  if(f.sizeId) terms.push(Prisma.sql`v.size_id = ${f.sizeId}`);
  if(f.group) terms.push(Prisma.sql`c.stock_group = ${f.group}::"StockGroup"`);
  if(f.kind) terms.push(Prisma.sql`p.simple = ${f.kind==="simple"}`);
  if(f.flavor) terms.push(Prisma.sql`c.stock_group='SUPPLEMENT' AND lower(v.flavor)=lower(${f.flavor})`);
  if(f.status) terms.push(statusSql[f.status]);
  if(f.search){
    const pattern="%"+f.search.replace(/[\\%_]/g,"\\$&")+"%";
    terms.push(Prisma.sql`(p.name ILIKE ${pattern} OR p.code ILIKE ${pattern} OR v.sku ILIKE ${pattern} OR v.barcode ILIKE ${pattern})`);
  }
  return Prisma.join(terms," AND ");
}
export const stockJoins=Prisma.sql`FROM stock_positions sp JOIN product_variants v ON v.id=sp.variant_id
  JOIN products p ON p.id=v.product_id JOIN categories c ON c.id=p.category_id JOIN locations l ON l.id=sp.location_id`;
export async function lowStockCount(locationId?:string,variantId?:string,search?:string) {
  const [row]=await prisma.$queryRaw<{count:bigint}[]>`SELECT count(*) AS count ${stockJoins}
    WHERE ${stockWhere({locationId,variantId,search,status:"low"})}`;
  return Number(row.count);
}
