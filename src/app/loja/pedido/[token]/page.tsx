import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { OrderStatus } from "@/components/loja/order-status";
import { expireOnlineOrders } from "@/services/maintenance-service";
import { getOnlineOrder } from "@/services/online-order-service";

export const metadata: Metadata = { title: "Seu pedido", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function OrderPage({ params }: { params: Promise<{ token: string }> }): Promise<React.JSX.Element> {
  await connection();
  const { token } = await params;
  let order = await getOnlineOrder(token);
  if (order?.pix && !order.pixReported && new Date(order.expiresAt) < new Date()) {
    await expireOnlineOrders().catch((error: unknown) => console.error("Falha ao expirar pedidos da loja online:", error));
    order = await getOnlineOrder(token);
  }
  if (!order) notFound();
  return <OrderStatus order={order} token={token} />;
}
