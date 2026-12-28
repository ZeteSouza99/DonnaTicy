import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { refreshPrintQueue } from "@/lib/store-cache";
import { DEMO_COOKIE, DEMO_COOKIE_SECONDS, reportDemoPix, STORE_DEMO } from "@/services/demo-store";
import { reportPix } from "@/services/online-order-service";

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  try {
    const { token } = await params;
    if (STORE_DEMO) {
      const response = new NextResponse(null, { status: 204 });
      response.cookies.set(DEMO_COOKIE, reportDemoPix(request.cookies.get(DEMO_COOKIE)?.value, token), {
        httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: DEMO_COOKIE_SECONDS,
      });
      return response;
    }
    await reportPix(token);
    refreshPrintQueue();
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleApiError(error, request);
  }
}
