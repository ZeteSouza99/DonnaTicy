import { describe, expect, it } from "vitest";
import { actionForMethod, can, canAccessPath, resourceForApiPath } from "@/lib/permissions";

describe("conta única", () => {
  it("o administrador pode operar todos os módulos", () => {
    for (const resource of ["catalog", "orders", "purchasing", "logistics", "financial", "settings"] as const) {
      for (const action of ["read", "write", "manage"] as const) expect(can("SUPER_ADMIN", resource, action)).toBe(true);
    }
    expect(canAccessPath("SUPER_ADMIN", "/dashboard", "GET")).toBe(true);
  });
  it.each(["STORE_MANAGER", "SELLER", "BUYER", "VIEWER", "ECOM_ADMIN", "WAREHOUSE_OP", "FINANCE", "MARKETING", ""])(
    "recusa o perfil anterior ou desconhecido %s inclusive em caminhos sem mapeamento", role => {
      expect(can(role, "catalog", "read")).toBe(false);
      expect(canAccessPath(role, "/api/orders", "POST")).toBe(false);
      expect(canAccessPath(role, "/dashboard", "GET")).toBe(false);
    });
  it("mantém o contrato de autorização das rotas", () => {
    expect(actionForMethod("DELETE")).toBe("write");
    expect(actionForMethod("GET")).toBe("read");
    expect(resourceForApiPath("/api/sales/exchanges")).toBe("orders");
  });
});
