import { z } from "@/lib/zod";

/** Regras da loja online. Também roda no navegador: não importe Prisma nem nada de Node aqui. */

function validCpf(digits: string): boolean {
  if (/^(\d)\1{10}$/.test(digits)) return false;
  return [9, 10].every((size) => {
    const sum = [...digits.slice(0, size)].reduce((total, digit, index) => total + Number(digit) * (size + 1 - index), 0);
    return ((sum * 10) % 11) % 10 === Number(digits[size]);
  });
}

/** Um celular sem +55 parece um CPF e o banco recusaria o Pix: por isso os dígitos do CPF são conferidos. */
export function isPixKey(key: string): boolean {
  if (/^\d{11}$/.test(key)) return validCpf(key);
  return /^\+55\d{10,11}$/.test(key) || /^[A-Z0-9]{12}\d{2}$/.test(key) ||
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key) || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key);
}

export const onlineStoreSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  pixKey: z.string().trim().max(77)
    .refine((key) => key === "" || isPixKey(key), "Chave Pix inválida. Celular leva +55; CPF e CNPJ, só números.")
    .default(""),
  pixName: z.string().trim().max(25, "Use até 25 letras.").default(""),
  pixCity: z.string().trim().min(2).max(15, "Use até 15 letras.").default("Manaus"),
  deliveryFee: z.number().min(0).max(9999).multipleOf(0.01).default(30),
  whatsapp: z.string().regex(/^(\d{10,11})?$/, "Informe DDD e número, só dígitos.").default(""),
  /** Tempo que a peça fica reservada à espera do Pix. */
  pixMinutes: z.number().int().min(15).max(1440).default(120),
}).refine((value) => !value.enabled || (value.pixKey !== "" && value.pixName.length >= 2), {
  path: ["pixKey"], message: "Informe a chave Pix e o nome de quem recebe antes de abrir a loja.",
});
export type OnlineStoreSettings = z.infer<typeof onlineStoreSettingsSchema>;

/** Faixa de CEP do município de Manaus. */
export function isManausZip(zip: string): boolean {
  const digits = Number(zip.replace(/\D/g, ""));
  return digits >= 69_000_000 && digits <= 69_099_999;
}

export const MAX_UNITS_PER_ITEM = 5;
export const MAX_BAG_ITEMS = 20;

export const onlineOrderSchema = z.object({
  name: z.string().trim().min(3, "Informe seu nome completo.").max(120),
  phone: z.string().transform((value) => value.replace(/\D/g, "").replace(/^55(?=\d{11}$)/, ""))
    .pipe(z.string().regex(/^[1-9]\d9\d{8}$/, "Informe um celular com DDD, como 92 99999-9999.")),
  address: z.object({
    zipCode: z.string().regex(/^\d{5}-?\d{3}$/, "Informe o CEP com 8 números.")
      .refine(isManausZip, "Por enquanto entregamos só em Manaus (CEP 69000-000 a 69099-999)."),
    street: z.string().trim().min(3, "Informe a rua.").max(120),
    number: z.string().trim().min(1, "Informe o número.").max(20),
    complement: z.string().trim().max(120).optional(),
    district: z.string().trim().min(2, "Informe o bairro.").max(80),
  }),
  notes: z.string().trim().max(300).optional(),
  items: z.array(z.object({
    variantId: z.string().min(1).max(60),
    quantity: z.number().int().min(1).max(MAX_UNITS_PER_ITEM),
  })).min(1, "Sua sacola está vazia.").max(MAX_BAG_ITEMS)
    .refine((items) => new Set(items.map((item) => item.variantId)).size === items.length, "Peça repetida na sacola."),
  /** Total mostrado na tela; se o preço mudou, a compradora confere antes de pagar. */
  expectedTotal: z.number().nonnegative(),
});
export type OnlineOrderInput = z.infer<typeof onlineOrderSchema>;

const SMALL_WORDS = new Set(["com", "de", "da", "do", "das", "dos", "e", "em", "para", "sem"]);

/** "CASACO MANGA C/ BOLSO" → "Casaco Manga com Bolso". */
export function displayName(name: string): string {
  return name.trim().toLocaleLowerCase("pt-BR").replace(/(^|\s)c\/\s*/g, "$1com ").split(/\s+/)
    .map((word, index) => index > 0 && SMALL_WORDS.has(word) ? word
      : word.replace(/(^|[-/])\p{L}/gu, (letter) => letter.toLocaleUpperCase("pt-BR")))
    .join(" ");
}

/** "TAM. ÚNICO" → "único"; os demais tamanhos ficam como estão. */
export function displaySize(size: string): string {
  return /[úu]nico/i.test(size) ? "único" : size.trim();
}

export function productPath(code: string): string {
  return `/loja/peca/${encodeURIComponent(code.toLowerCase())}`;
}

/** Fotos da demonstração são arquivos do próprio site, não do banco. */
export const DEMO_PHOTO_PREFIX = "demo:";

export function photoUrl(id: string, size: "p" | "g" = "g"): string {
  if (id.startsWith(DEMO_PHOTO_PREFIX)) return `/loja-demo/${id.slice(DEMO_PHOTO_PREFIX.length)}`;
  return `/api/loja/fotos/${id}?t=${size}`;
}
