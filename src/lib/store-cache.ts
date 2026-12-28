import { revalidateTag } from "next/cache";

export const STORE_TAG = "online-store";
export const PRINT_QUEUE_TAG = "print-queue";

/** A próxima visita já vê o catálogo novo. */
export function refreshStore(): void {
  revalidateTag(STORE_TAG, { expire: 0 });
}

/** Avisa o serviço de impressão, que só consulta o banco quando a fila muda. */
export function refreshPrintQueue(): void {
  revalidateTag(PRINT_QUEUE_TAG, { expire: 0 });
}
