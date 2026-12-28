import type { Metadata } from "next";
import { StoreGate } from "@/components/loja/store-gate";
import { Checkout } from "@/components/loja/checkout";

export const metadata: Metadata = { title: "Sacola", robots: { index: false } };

export default function BagPage(): React.JSX.Element {
  return <StoreGate><Checkout /></StoreGate>;
}
