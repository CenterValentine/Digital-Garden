/**
 * Admin API - Instance-wide switches
 *
 * GET   /api/admin/platform-settings          → every setting with its current value
 * PATCH /api/admin/platform-settings {key, value} → change one (validated by the registry)
 *
 * Owner only. Every change is written to the audit log with old and new values.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { logAuditAction, handleApiError } from "@/lib/domain/admin/audit";
import { AUDIT_ACTIONS } from "@/lib/domain/admin/api-types";
import { isPlatformSettingKey } from "@/lib/domain/platform-settings/registry";
import { listPlatformSettings, setPlatformSetting } from "@/lib/domain/platform-settings/service";

export async function GET() {
  try {
    await requireRole("owner");
    return NextResponse.json({ success: true, data: { settings: await listPlatformSettings() } });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await requireRole("owner");
    const body = (await request.json().catch(() => null)) as { key?: unknown; value?: unknown } | null;
    const key = typeof body?.key === "string" ? body.key : "";
    if (!isPlatformSettingKey(key)) {
      return NextResponse.json(
        { success: false, error: { code: "VALIDATION_ERROR", message: `Unknown setting "${key}"` } },
        { status: 400 },
      );
    }
    let change: { previous: unknown; value: unknown };
    try {
      change = await setPlatformSetting(key, body?.value, session.user.id);
    } catch {
      return NextResponse.json(
        { success: false, error: { code: "VALIDATION_ERROR", message: `That isn't a valid value for "${key}"` } },
        { status: 400 },
      );
    }
    await logAuditAction(
      session.user.id,
      AUDIT_ACTIONS.PLATFORM_SETTING_CHANGED,
      { key, previous: change.previous, value: change.value },
      request,
    );
    return NextResponse.json({ success: true, data: { key, value: change.value } });
  } catch (error) {
    return handleApiError(error);
  }
}
