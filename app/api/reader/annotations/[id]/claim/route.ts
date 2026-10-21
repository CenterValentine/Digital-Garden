/**
 * POST /api/reader/annotations/[id]/claim — the highlight as a row in the
 * Claims database beside its book or paper (created on first use).
 * Re-sending updates the same row.
 */

import { sendAnnotationToClaims } from "@/lib/domain/reader/server/claims";
import { readerRouteWithParams } from "@/lib/domain/reader/server/route";

export const POST = readerRouteWithParams<{ id: string }, unknown>(
  "/api/reader/annotations/[id]/claim",
  async ({ ownerId, params }) => sendAnnotationToClaims(ownerId, params.id)
);
