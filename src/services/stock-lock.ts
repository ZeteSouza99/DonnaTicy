import {ValidationError} from "@/lib/errors";
import {storeDay} from "@/lib/date";
import {serverEnv} from "@/lib/env";
import type { Prisma } from "@prisma/client";

interface StockKey {
  locationId: string;
  variantId: string;
}

/** Mesmo ordenamento em vendas, cancelamentos, trocas e devoluções multi-item. */
export async function lockStockPositions(tx: Prisma.TransactionClient, positions: StockKey[]): Promise<void> {
  await tx.$queryRaw`SELECT set_config('donnaticy.store_timezone',${serverEnv().APP_TIMEZONE},true)`;
  const keys = new Map(positions.map((position) => [`${position.locationId}:${position.variantId}`, position]));
  for (const key of [...keys.keys()].sort()) {
    const { locationId, variantId } = keys.get(key)!;
    // Serializa também posições ainda inexistentes, que podem ser criadas na devolução.
    await tx.$queryRaw`
      SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${`stock:${key}`}, 0))
    `;
    await tx.$queryRaw`
      SELECT id FROM stock_positions
      WHERE location_id = ${locationId} AND variant_id = ${variantId}
      FOR UPDATE
    `;
  }
}

/** Quantidades legadas sem lote seguem disponíveis; saldos identificados vencidos ficam fora da venda. */
export async function assertUsableLots(tx:Prisma.TransactionClient, locationId:string,items:{variantId:string;quantity:number}[],picking=false){
  const day=new Date(storeDay(new Date(),serverEnv().APP_TIMEZONE)+"T00:00:00Z");
  const expired=await tx.stockLot.groupBy({by:["variantId"],where:{variantId:{in:items.map(i=>i.variantId)},locationId,expiresOn:{lt:day},quantity:{gt:0}},_sum:{quantity:true}});
  if(!expired.length)return;
  const positions=await tx.stockPosition.findMany({where:{variantId:{in:expired.map(e=>e.variantId)},locationId}});
  for(const e of expired){const pos=positions.find(v=>v.variantId===e.variantId);const requested=items.filter(v=>v.variantId===e.variantId).reduce((s,i)=>s+i.quantity,0);
    if(!pos||pos.quantity-(picking?0:pos.reservedQty)-(e._sum.quantity??0)<requested)throw new ValidationError("Saldo insuficiente em unidades fora dos lotes vencidos. Confira a separação.");}
}

/**
 * Baixa física que nunca consome peça reservada para pedido.
 * Retorna `false`, sem alterar nada, quando o saldo vendável não cobre a quantidade.
 */
export async function deductAvailableStock(
  tx: Prisma.TransactionClient,
  { locationId, variantId }: StockKey,
  quantity: number,
): Promise<boolean> {
  const updated = await tx.$executeRaw`
    UPDATE stock_positions
    SET quantity = quantity - ${quantity}, updated_at = ${new Date()}
    WHERE location_id = ${locationId}
      AND variant_id = ${variantId}
      AND quantity - reserved_qty >= ${quantity}
  `;
  return updated === 1;
}