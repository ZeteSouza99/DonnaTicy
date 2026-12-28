"use client";

import Link from "next/link";
import { useBag } from "./bag";

export function BagLink(): React.JSX.Element {
  const count = useBag().reduce((sum, item) => sum + item.quantity, 0);
  return (
    <Link href="/loja/sacola" className="loja-sacola-link" aria-label={count === 1 ? "Sacola, 1 peça" : `Sacola, ${count} peças`}>
      Sacola{count > 0 && <span key={count}>{count}</span>}
    </Link>
  );
}
