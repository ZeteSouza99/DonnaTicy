import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

const open = (host: string, path = "/") => proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));

describe("endereço da loja online", () => {
  it("abre a vitrine na raiz, sem mudar a entrada do ERP", async () => {
    expect((await open("donnaticyonline.vercel.app")).headers.get("location")).toBe("https://donnaticyonline.vercel.app/loja");
    expect((await open("donnaticy.vercel.app")).headers.get("location")).toBeNull();
  });
  it("não expõe o ERP a quem chega pela loja", async () => {
    expect((await open("donnaticyonline.vercel.app", "/dashboard")).headers.get("location")).toBe("https://donnaticyonline.vercel.app/login");
    expect((await open("donnaticyonline.vercel.app", "/api/orders")).status).toBe(401);
    expect((await open("donnaticyonline.vercel.app", "/loja")).headers.get("location")).toBeNull();
  });
});
