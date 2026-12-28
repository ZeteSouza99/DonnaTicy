import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { refreshPrintQueue } from "@/lib/store-cache";
import { z } from "@/lib/zod";
import { finishPrintJob, requirePrintAgent } from "@/services/print-queue-service";

const resultSchema = z.object({ ok: z.boolean(), error: z.string().max(2000).optional() });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    requirePrintAgent(request);
    const { id } = await params;
    await finishPrintJob(id, resultSchema.parse(await request.json()));
    refreshPrintQueue();
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
