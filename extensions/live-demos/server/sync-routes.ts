import "server-only";

/**
 * The helper's Live Demo routes (sync-token auth, like the rest of /api/sync):
 *   POST /api/sync/demos/[id]/builds           { files, publishedBy? } → presigned PUTs + token
 *   POST /api/sync/demos/[id]/builds/complete  { token, files }        → the published release
 * `app/api/sync/demos/**` files authenticate (verifySyncBearer, like every
 * sync route — `pnpm sync:check` pins that) and hand the principal here.
 */

import { NextResponse, type NextRequest } from "next/server";
import type { SyncPrincipal } from "@/lib/domain/sync/auth";
import { validRootIds } from "@/lib/domain/sync/feed";
import { inScope } from "@/lib/domain/sync/writes";
import { isUuid } from "@/lib/domain/sync/feed-logic";
import { beginBuildUpload, completeBuildUpload } from "./build-upload";
import { checkBuildClaims } from "../lib/build-claims";
import { loadOwnedDemo, type DemoRecord } from "./service";

type IdParams = { params: Promise<{ id: string }> };

function fail(status: number, error: string, message: string) {
  return NextResponse.json({ ok: false, error, message }, { status });
}

export function unlinked() {
  return fail(401, "unauthorized", "This Mac isn't linked (garden status).");
}

async function demoForHelper(principal: SyncPrincipal, params: IdParams["params"]): Promise<{ demo?: DemoRecord; response?: NextResponse }> {
  const { id } = await params;
  if (!isUuid(id)) return { response: fail(400, "BAD_REQUEST", "Not a demo id.") };
  const demo = await loadOwnedDemo(id, principal.userId);
  const scope = { ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) };
  if (!demo || !(await inScope(scope, id))) return { response: fail(404, "NOT_FOUND", "No Live Demo with that id is reachable from this Mac.") };
  return { demo };
}

export async function postBuildBegin(request: NextRequest, { params }: IdParams, principal: SyncPrincipal) {
  const { demo, response } = await demoForHelper(principal, params);
  if (!demo) return response;
  const body = (await request.json().catch(() => null)) as { files?: unknown; publishedBy?: unknown } | null;
  const claims = checkBuildClaims(body?.files);
  if (claims.error || !claims.files) return fail(400, "BAD_REQUEST", claims.error ?? "Invalid file list.");
  const plan = await beginBuildUpload(demo, claims.files, body?.publishedBy === "ai" ? "ai" : "user");
  return NextResponse.json({ ok: true, ...plan });
}

export async function postBuildComplete(request: NextRequest, { params }: IdParams, principal: SyncPrincipal) {
  const { demo, response } = await demoForHelper(principal, params);
  if (!demo) return response;
  const body = (await request.json().catch(() => null)) as { token?: unknown; files?: unknown } | null;
  if (typeof body?.token !== "string") return fail(400, "BAD_REQUEST", "token is required.");
  const claims = checkBuildClaims(body.files);
  if (claims.error || !claims.files) return fail(400, "BAD_REQUEST", claims.error ?? "Invalid file list.");
  const result = await completeBuildUpload(demo, body.token, claims.files, request);
  if (result.error) return fail(result.error.status, result.error.code, result.error.message);
  const outcome = result.outcome;
  if (!outcome?.published) {
    const blocking = (outcome?.preflight.issues ?? []).filter((i) => i.severity === "block").map((i) => i.message);
    return NextResponse.json({ ok: false, error: "PREFLIGHT_BLOCKED", message: blocking.join(" ") || "Not published.", issues: outcome?.preflight.issues ?? [] }, { status: 422 });
  }
  return NextResponse.json({
    ok: true,
    published: true,
    url: outcome.url,
    releaseId: outcome.releaseId,
    fileCount: outcome.fileCount,
    totalBytes: outcome.totalBytes,
    warnings: outcome.preflight.issues.filter((i) => i.severity === "warn").map((i) => i.message),
  });
}
