import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const API_DIR = join(process.cwd(), "src/app/api");
// Sem sessão por definição.
const PUBLIC_ROUTES = new Set(["auth/login", "auth/logout", "health", "maintenance",
  // Loja online: a compradora não tem conta; o pedido dela é aberto pelo código secreto do link.
  "loja/pedidos", "loja/pedidos/[token]/pix", "loja/sacola", "loja/fotos/[id]"]);
// Computador da impressora: credencial própria, sem sessão.
const PRINT_AGENT_ROUTES = new Set(["print-agent/next", "print-agent/[id]"]);
// A sessão já precisa pertencer ao administrador principal.
const AUTH_ONLY_ROUTES = new Set(["auth/me", "auth/change-password", "auth/mfa", "search"]);

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name === "route.ts" ? [path] : [];
  });
}

describe("guardas das rotas de API", () => {
  const files = routeFiles(API_DIR);

  it("encontra as rotas", () => {
    expect(files.length).toBeGreaterThan(70);
  });

  for (const file of files) {
    const route = relative(API_DIR, file).replace(/\\/g, "/").replace(/\/route\.ts$/, "");
    if (PUBLIC_ROUTES.has(route)) continue;

    it(`${route}: todo handler passa pela matriz de permissões`, () => {
      const handlers = readFileSync(file, "utf8")
        .split(/^export (?:async )?function (?=GET|POST|PUT|PATCH|DELETE)/m)
        .slice(1);
      expect(handlers.length).toBeGreaterThan(0);

      const guard = AUTH_ONLY_ROUTES.has(route)
        ? /await requireAuth\(request\)/
        : PRINT_AGENT_ROUTES.has(route) ? /requirePrintAgent\(request\)/
        : /await requirePermission\(request,\s*"\w+",\s*"(read|write|manage)"\)/;
      for (const handler of handlers) {
        const name = handler.slice(0, handler.indexOf("("));
        expect(guard.test(handler), `${route} ${name}`).toBe(true);
      }
    });
  }
});
