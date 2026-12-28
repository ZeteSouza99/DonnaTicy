import sharp from "sharp";
import { ValidationError } from "@/lib/errors";

export const MAX_PHOTOS = 8;
/** Abaixo do limite de corpo das funções da Vercel (4,5 MB); a tela já reduz a foto antes do envio. */
const MAX_BYTES = 4 * 1024 * 1024;
const RATIO = 5 / 4;

/** Corta em 4:5 e gera os dois tamanhos da loja. Regravar a imagem também remove localização e dados do celular. */
export async function preparePhoto(input: Buffer): Promise<{ large: Uint8Array<ArrayBuffer>; small: Uint8Array<ArrayBuffer> }> {
  if (input.length === 0 || input.length > MAX_BYTES) throw new ValidationError("Envie uma foto de até 4 MB.");
  const resize = async (width: number, quality: number) => {
    const output = await sharp(input, { limitInputPixels: 60_000_000 }).rotate()
      .resize(width, Math.round(width * RATIO), { fit: "cover", position: "attention" })
      .webp({ quality }).toBuffer();
    return new Uint8Array(output);
  };
  try {
    const [large, small] = await Promise.all([resize(1080, 76), resize(480, 70)]);
    return { large, small };
  } catch {
    throw new ValidationError("Não foi possível ler a foto. Envie JPG, PNG ou WebP.");
  }
}
