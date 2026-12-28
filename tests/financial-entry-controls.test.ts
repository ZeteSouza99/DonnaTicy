import { expect, it } from "vitest";
import { canEditAccounting, canDeleteEntry, canEditEntry } from "@/lib/financial-entry-controls";

it("despesa da nota oferece somente baixa enquanto pendente e nenhuma edição após liquidada", () => {
  const note = {status:"PENDING",type:"EXPENSE",invoiceId:"invoice",cancellationOrderId:null};
  expect(canDeleteEntry(note)).toBe(false);
  expect(canEditAccounting(note)).toBe(false);
  expect(canEditEntry(note)).toBe(true);
  expect(canEditEntry({...note,status:"PAID"})).toBe(false);
  expect(canEditAccounting({...note,invoiceId:null})).toBe(true);
});
