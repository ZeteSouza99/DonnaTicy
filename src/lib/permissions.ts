export type Resource =
  | "catalog"
  | "inventory"
  | "orders"
  | "customers"
  | "financial"
  | "purchasing"
  | "logistics"
  | "crm"
  | "users"
  | "imports"
  | "invoices"
  | "reports"
  | "dashboard"
  | "settings";

/** `manage`: editar/excluir cadastros e aprovar operações sensíveis. */
export type Action = "read" | "write" | "manage";

const ALL_RESOURCES: readonly Resource[] = [
  "catalog",
  "inventory",
  "orders",
  "customers",
  "financial",
  "purchasing",
  "logistics",
  "crm",
  "users",
  "imports",
  "invoices",
  "reports",
  "dashboard",
  "settings",
];

/** Os dados operacionais são privados da conta administradora da instalação. */
export function can(role: string, resource: Resource, action: Action): boolean {
  return role === "SUPER_ADMIN" && ALL_RESOURCES.includes(resource) && ["read", "write", "manage"].includes(action);
}

/** Métodos HTTP considerados de escrita. */
export function actionForMethod(method: string): Action {
  return method === "GET" || method === "HEAD" || method === "OPTIONS" ? "read" : "write";
}

const API_PREFIX_TO_RESOURCE: ReadonlyArray<readonly [string, Resource]> = [
  ["/api/settings", "settings"],
  ["/api/catalog", "catalog"],
  ["/api/online-store", "catalog"],
  ["/api/inventory", "inventory"],
  ["/api/orders", "orders"],
  ["/api/sales", "orders"],
  ["/api/customers", "customers"],
  ["/api/financial", "financial"],
  ["/api/purchasing", "purchasing"],
  ["/api/logistics", "logistics"],
  ["/api/crm", "crm"],
  ["/api/users", "users"],
  ["/api/imports", "imports"],
  ["/api/invoices", "invoices"],
  ["/api/reports", "reports"],
  ["/api/dashboard", "dashboard"],
];

const PAGE_PREFIX_TO_RESOURCE: ReadonlyArray<readonly [string, Resource]> = [
  ["/dashboard/catalogo", "catalog"],
  ["/dashboard/loja-online", "catalog"],
  ["/dashboard/pendencias", "dashboard"],
  ["/dashboard/estoque", "inventory"],
  ["/dashboard/vendas", "orders"],
  ["/dashboard/clientes", "customers"],
  ["/dashboard/financeiro", "financial"],
  ["/dashboard/compras", "purchasing"],
  ["/dashboard/logistica", "logistics"],
  ["/dashboard/crm", "crm"],
  ["/dashboard/notas-fiscais", "invoices"],
  ["/dashboard/relatorios", "reports"],
  ["/dashboard/configuracoes", "settings"],
];

/** Recurso associado a um caminho de API (`null` quando não mapeado). */
export function resourceForApiPath(pathname: string): Resource | null {
  const match = API_PREFIX_TO_RESOURCE.find(([prefix]) => pathname.startsWith(prefix));
  return match ? match[1] : null;
}

/** Recurso associado a uma página do dashboard (`null` para o home `/dashboard`). */
export function resourceForPagePath(pathname: string): Resource | null {
  const match = PAGE_PREFIX_TO_RESOURCE.find(([prefix]) => pathname.startsWith(prefix));
  return match ? match[1] : null;
}

/**
 * Decisão de acesso usada pelo middleware. Caminhos não mapeados são liberados
 * (a rota ainda passa por `requireAuth`/`requirePermission` no handler).
 */
export function canAccessPath(role: string, pathname: string, method: string): boolean {
  if (role !== "SUPER_ADMIN") return false;
  if (pathname.startsWith("/api/")) {
    const resource = resourceForApiPath(pathname);
    if (!resource) return true;
    return can(role, resource, actionForMethod(method));
  }

  if (pathname.startsWith("/dashboard")) {
    const resource = resourceForPagePath(pathname);
    if (!resource) return true;
    return can(role, resource, "read");
  }

  return true;
}
