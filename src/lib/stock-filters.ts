export const stockGroups = ["APPAREL", "SUPPLEMENT", "OTHER"] as const;
export const stockGroupLabels = {APPAREL:"Roupas", SUPPLEMENT:"Suplementos", OTHER:"Outros produtos"} as const;
export const stockStatuses = ["last", "low", "empty", "available", "reserved", "attention", "ok"] as const;
export const stockStatusLabels = {
  last:"Última unidade",
  low:"Estoque baixo (até o mínimo)", empty:"Sem saldo disponível", available:"Com saldo disponível",
  reserved:"Com reserva", attention:"Atenção (estoque de segurança)", ok:"Estoque OK",
} as const;

export function stockUnits(quantity:number,unit:string){
  const u=unit.trim().toUpperCase();
  const names:Record<string,[string,string]>={CX:["caixa","caixas"],FLACONETE:["flaconete","flaconetes"],UN:["unidade","unidades"],PC:["peça","peças"],"PÇ":["peça","peças"]};
  return quantity.toLocaleString("pt-BR")+" "+(names[u]?.[quantity===1?0:1]??u);
}
