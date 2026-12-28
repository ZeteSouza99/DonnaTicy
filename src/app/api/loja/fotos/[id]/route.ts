import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handleApiError, NotFoundError } from "@/lib/errors";

/** Uma foto nunca muda depois de gravada (trocar cria outro id), por isso o cache é permanente. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id } = await params;
    const small = request.nextUrl.searchParams.get("t") === "p";
    const photo = await prisma.productPhoto.findUnique({ where: { id }, select: { large: !small, small } });
    const bytes = small ? photo?.small : photo?.large;
    if (!bytes) throw new NotFoundError("Foto");
    return new NextResponse(new Uint8Array(bytes), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable" },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
