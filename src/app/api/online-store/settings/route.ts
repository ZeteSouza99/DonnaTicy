import { NextRequest, NextResponse } from "next/server";
import { createAuditLogTx, getClientIp } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";
import { onlineStoreSettingsSchema } from "@/lib/online-store";
import { refreshStore } from "@/lib/store-cache";
import { loadOnlineStoreSettings, saveOnlineStoreSettings } from "@/services/online-catalog-service";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission(request, "settings", "read");
    return NextResponse.json(await loadOnlineStoreSettings());
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await requirePermission(request, "settings", "manage");
    const value = onlineStoreSettingsSchema.parse(await request.json());
    await prisma.$transaction(async (tx) => {
      await saveOnlineStoreSettings(tx, value);
      await createAuditLogTx(tx, { session, ipAddress: getClientIp(request) }, "UPDATE", "Setting", "online_store", value);
    });
    refreshStore();
    return NextResponse.json(value);
  } catch (error) {
    return handleApiError(error, request);
  }
}
