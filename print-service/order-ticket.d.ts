export interface OrderTicketData {
  code: string;
  createdAt: string;
  timeZone?: string;
  /** Pix já confirmado pela loja. */
  paid: boolean;
  /** A ficha já foi enviada antes, sem confirmação de impressão. */
  repeated: boolean;
  recipient: string;
  phone: string;
  address: { street: string; complement?: string; district: string; zipCode: string };
  items: { name: string; color: string; size: string; sku: string; quantity: number; totalPrice: number }[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  notes?: string;
  /** Endereço do pedido no sistema, impresso como QR Code. */
  url: string;
}
export function buildOrderTicket(order: OrderTicketData): Buffer;
