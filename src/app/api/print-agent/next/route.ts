import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { claimPrintJob, hasPrintJobs, requirePrintAgent } from "@/services/print-queue-service";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    requirePrintAgent(request);
    const job = (await hasPrintJobs()) ? await claimPrintJob(request.nextUrl.origin) : null;
    return NextResponse.json({ job }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleApiError(error, request);
  }
}
