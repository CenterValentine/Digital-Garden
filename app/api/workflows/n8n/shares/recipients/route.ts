/**
 * GET /api/workflows/n8n/shares/recipients → { recipients }
 * The owner's connections who can receive a share. Only connections are ever
 * listed, so the picker can't be used to learn who has an account.
 */
import { NextResponse } from "next/server";

import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { listShareRecipients } from "@/extensions/workflows/server/n8n-share/service";
import { NO_STORE, shareRouteError } from "@/extensions/workflows/server/n8n-share/http";

export async function GET() {
  try {
    const session = await requireRole("member");
    return NextResponse.json({ recipients: await listShareRecipients(session.user.id) }, { headers: NO_STORE });
  } catch (error) {
    return shareRouteError(error, "recipients_failed");
  }
}
