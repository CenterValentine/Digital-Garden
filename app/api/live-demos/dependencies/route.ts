/**
 * Admin → Live Demos → Dependencies (LIVE-DEMOS-PLAN §16.3–16.4, L2e).
 *
 * GET  → the verified list, requests with their signals, the audit trail.
 * POST {op, name, installScripts?, reason?} → approve / deny / revoke / undo-deny.
 *
 * The ONLY route that changes the trusted list: owner role, plus a sign-in
 * from the last 30 minutes (checked again inside writeTrustList). No MCP
 * tool, chat tool or gateway path reaches the writer (`demos:deps:check`).
 */

import { NextResponse } from "next/server";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { dependencyAdminState, sessionIsFresh, writeTrustList, type TrustOpKind } from "@/extensions/live-demos/server/deps";

export const dynamic = "force-dynamic";

const OWNER_OPS: readonly TrustOpKind[] = ["approve", "deny", "revoke", "undo-deny"];

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

function handleError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (/unauthori[sz]ed|not authenticated/i.test(message)) return errorResponse(401, "UNAUTHORIZED", "Sign in first.");
  if (/forbidden|permission|role/i.test(message)) return errorResponse(403, "FORBIDDEN", "Owner only.");
  return errorResponse(500, "INTERNAL_ERROR", "Couldn't load the dependency list.");
}

export async function GET() {
  try {
    const session = await requireRole("owner");
    const [state, fresh] = await Promise.all([dependencyAdminState(), sessionIsFresh(session.sessionId, session.user.id)]);
    return NextResponse.json({ success: true, data: { ...state, freshSignIn: fresh } }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireRole("owner");
    const body = (await request.json().catch(() => ({}))) as { op?: unknown; name?: unknown; installScripts?: unknown; reason?: unknown };
    const op = typeof body.op === "string" ? (body.op as TrustOpKind) : null;
    if (!op || !OWNER_OPS.includes(op)) return errorResponse(400, "VALIDATION_ERROR", `op is one of ${OWNER_OPS.join(", ")}.`);
    if (typeof body.name !== "string" || !body.name.trim()) return errorResponse(400, "VALIDATION_ERROR", "name is required.");
    const result = await writeTrustList(
      { op, name: body.name, installScripts: body.installScripts === true, reason: typeof body.reason === "string" ? body.reason : undefined },
      { kind: "owner", userId: session.user.id, sessionId: session.sessionId },
    );
    if (!result.ok) return errorResponse(result.needsFreshSignIn ? 403 : 400, result.needsFreshSignIn ? "FRESH_SIGN_IN_REQUIRED" : "REFUSED", result.error ?? "Refused.");
    return NextResponse.json({ success: true, data: await dependencyAdminState() });
  } catch (error) {
    return handleError(error);
  }
}
