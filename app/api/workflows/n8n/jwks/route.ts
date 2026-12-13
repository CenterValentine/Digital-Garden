/**
 * GET /api/workflows/n8n/jwks — the PUBLIC key the n8n gate Worker uses to check
 * entry tickets. Public by design: it can verify tickets, never sign them.
 */
import { NextResponse } from "next/server";

import { n8nTicketPublicJwks } from "@/extensions/workflows/server/n8n-access/ticket";

export function GET() {
  return NextResponse.json(n8nTicketPublicJwks(), {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
