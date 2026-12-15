/**
 * POST /api/workflows/n8n/shares/:id/run — D13 "Run it for me": NOT BUILT.
 *
 * Undecided by the owner (2026-12-12). When built it runs with the SHARER's
 * accounts and shows only the final step's output, so it needs per-share
 * consent first. Until then it answers 501 and runs nothing.
 */
import { errorResponse } from "@/extensions/workflows/server/http";

export async function POST() {
  return errorResponse(501, "NOT_IMPLEMENTED", "Running a shared flow is coming later.");
}
