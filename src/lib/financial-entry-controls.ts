interface EntryState {
  status: string;
  type: string;
  invoiceId: string | null;
  sourceInvoiceId?:string|null;
  cancellationOrderId: string | null;
  order?: {status:string} | null;
}

export function canEditAccounting(entry: EntryState): boolean {
  return !entry.invoiceId && !entry.sourceInvoiceId && !entry.cancellationOrderId && !isImmutableEntry(entry);
}

function isImmutableEntry(entry: EntryState): boolean {
  return entry.status === "CANCELLED" || (entry.type === "REVENUE" && entry.order?.status === "CANCELLED");
}

export function canDeleteEntry(entry: EntryState): boolean {
  return !entry.invoiceId && !entry.sourceInvoiceId && !isImmutableEntry(entry) && !entry.cancellationOrderId;
}

export function canEditEntry(entry: EntryState): boolean {
  return !((entry.invoiceId || entry.sourceInvoiceId) && entry.status !== "PENDING") && !isImmutableEntry(entry) && (!entry.cancellationOrderId || entry.status === "PENDING");
}
