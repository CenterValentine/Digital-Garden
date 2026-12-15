import "server-only";

/** Thin HTTP mapping for the share routes: refusal codes → statuses, errors → one safe envelope. */
import { NextResponse } from "next/server";

import { logger } from "@/lib/core/logger";

import { isN8nOffline } from "../engines/n8n/flow-edit";
import { errorResponse } from "../http";
import type { ShareResult } from "./service";

const STATUS: Record<string, number> = {
  not_found: 404,
  bad_request: 400,
  conflict: 409,
  not_eligible: 403,
  flow: 400,
};

export const NO_STORE = { "Cache-Control": "no-store" } as const;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function shareResponse<T>(result: ShareResult<T>, wrap: (value: T) => Record<string, unknown>) {
  if (result.refusal) {
    const code = result.code ?? "bad_request";
    return errorResponse(STATUS[code] ?? 400, code.toUpperCase(), result.refusal);
  }
  return NextResponse.json(wrap(result.value as T), { headers: NO_STORE });
}

/** Never echoes internal error text (it may carry n8n's own messages). */
export function shareRouteError(error: unknown, event: string) {
  if (error instanceof Error && error.message.startsWith("Insufficient permissions")) {
    return errorResponse(403, "FORBIDDEN", "n8n Flows are available to members.");
  }
  if (error instanceof Error && /^(Unauthorized|Authentication required)/.test(error.message)) {
    return errorResponse(401, "UNAUTHORIZED", "Sign in to continue.");
  }
  if (isN8nOffline(error)) {
    return errorResponse(503, "N8N_UNAVAILABLE", "n8n Flows aren't available right now. Contact garden support.");
  }
  logger.error({
    layer: "route",
    event: `workflows_n8n_share:${event}`,
    summary: (error instanceof Error ? error.message : String(error)).slice(0, 300),
  });
  return errorResponse(500, "INTERNAL_ERROR", "Something went wrong with sharing. Try again shortly.");
}
