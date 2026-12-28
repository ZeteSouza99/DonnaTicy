import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { refreshPrintQueue } from "@/lib/store-cache";
import { reportPix } from "@/services/online-order-service";

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  try {
    await reportPix((await params).token);
    refreshPrintQueue();
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
