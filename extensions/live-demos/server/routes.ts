/**
 * Owner-side Live Demo route handlers. `app/api/live-demos/**` files are thin
 * wrappers around these (CLAUDE.md: extension areas are thin handlers).
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { buildDemoSlug, checkDemoSlug, randomDemoSuffix } from "../lib/slug";
import { isDemoSlugTaken } from "./create";
import { getDemoOrigin } from "./config";
import { prisma } from "@/lib/database/client";
import { findEnclosingDemo } from "@/lib/domain/content/demo-nesting.server";
import {
  loadOwnedDemo,
  mintDraftPreview,
  patchDemoSettings,
  planDemoSite,
  preflightFromPlan,
  publishDemo,
  rollbackDemo,
  setDemoExpiry,
  setDemoPaused,
  setDemoToolchain,
  summarizeDemo,
  unpublishDemo,
} from "./service";
import { runInWorkspace } from "./workspace";
import { DEMO_DATA_OPS, runDemoDataOp, type DemoDataOp } from "./demo-data";
import { isDemoActionAlias } from "../lib/actions";
import { demosOverview } from "./overview";

type IdParams = { params: Promise<{ id: string }> };

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

function handleError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  const isAuth = message === "Unauthorized" || message.toLowerCase().includes("auth");
  return errorResponse(isAuth ? 401 : 500, isAuth ? "UNAUTHORIZED" : "INTERNAL_ERROR", isAuth ? message : fallback);
}

async function ownedDemoOr404(params: IdParams["params"]) {
  const session = await requireAuth();
  const { id } = await params;
  const demo = await loadOwnedDemo(id, session.user.id);
  return { session, demo };
}

/** GET /api/live-demos/[id] — status, releases, views. */
export async function getDemo(request: Request, { params }: IdParams) {
  try {
    const { demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    return NextResponse.json({ success: true, data: await summarizeDemo(demo, request) });
  } catch (error) {
    return handleError(error, "Couldn't load the demo.");
  }
}

/**
 * PATCH /api/live-demos/[id] — { expiresAt?: string | null, paused?: boolean, toolchain?: boolean,
 * action?: { alias, enabled }, thirdPartyInDrafts?: boolean }.
 */
export async function patchDemo(request: Request, { params }: IdParams) {
  try {
    const { demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const body = (await request.json().catch(() => ({}))) as {
      expiresAt?: string | null;
      paused?: boolean;
      toolchain?: boolean;
      action?: { alias?: unknown; enabled?: unknown };
      thirdPartyInDrafts?: boolean;
    };
    if (body.expiresAt !== undefined) {
      const expiresAt = body.expiresAt === null ? null : new Date(body.expiresAt);
      if (expiresAt && Number.isNaN(expiresAt.getTime())) {
        return errorResponse(400, "VALIDATION_ERROR", "expiresAt is not a date.");
      }
      await setDemoExpiry(demo, expiresAt);
      demo.expiresAt = expiresAt;
    }
    if (typeof body.paused === "boolean") {
      await setDemoPaused(demo, body.paused);
      demo.status = body.paused ? "paused" : demo.currentReleaseId ? "live" : "draft";
    }
    if (typeof body.toolchain === "boolean" && body.toolchain !== demo.settings.toolchain) {
      await setDemoToolchain(demo, body.toolchain);
    }
    if (body.action) {
      const alias = typeof body.action.alias === "string" ? body.action.alias : "";
      if (!isDemoActionAlias(alias) || typeof body.action.enabled !== "boolean") {
        return errorResponse(400, "VALIDATION_ERROR", "action needs { alias, enabled }.");
      }
      // Live switches: they apply to the published release at once (D2 presets).
      const off = new Set(demo.settings.actionsDisabled);
      if (body.action.enabled) off.delete(alias);
      else off.add(alias);
      await patchDemoSettings(demo, { actionsDisabled: [...off] });
    }
    if (typeof body.thirdPartyInDrafts === "boolean") {
      await patchDemoSettings(demo, { thirdPartyInDrafts: body.thirdPartyInDrafts });
    }
    return NextResponse.json({ success: true, data: await summarizeDemo(demo, request) });
  } catch (error) {
    return handleError(error, "Couldn't update the demo.");
  }
}

/**
 * POST /api/live-demos/[id]/publish — `{ dryRun: true }` returns the preflight
 * only. A blocked preflight answers 422 with the issues; nothing is written.
 */
export async function postPublish(request: Request, { params }: IdParams) {
  try {
    const { demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const body = (await request.json().catch(() => ({}))) as { dryRun?: boolean };
    if (body.dryRun) {
      const preflight = preflightFromPlan(await planDemoSite(demo));
      return NextResponse.json({ success: true, data: { published: false, preflight } });
    }
    const outcome = await publishDemo(demo, "user", request);
    if (!outcome.published) {
      return NextResponse.json(
        { success: false, error: { code: "PREFLIGHT_BLOCKED", message: "Fix the blocking issues before publishing." }, data: outcome },
        { status: 422 },
      );
    }
    return NextResponse.json({ success: true, data: outcome });
  } catch (error) {
    return handleError(error, "Couldn't publish the demo.");
  }
}

/** DELETE /api/live-demos/[id]/publish — take it off its public address. */
export async function deletePublish(request: Request, { params }: IdParams) {
  try {
    const { demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    await unpublishDemo(demo);
    demo.status = "draft";
    return NextResponse.json({ success: true, data: await summarizeDemo(demo, request) });
  } catch (error) {
    return handleError(error, "Couldn't unpublish the demo.");
  }
}

/** POST /api/live-demos/[id]/preview — a 2-hour draft address for the owner (D4). */
export async function postPreview(request: Request, { params }: IdParams) {
  try {
    const { session, demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    if (!getDemoOrigin()) {
      return errorResponse(503, "NOT_CONFIGURED", "Set LIVE_DEMOS_ORIGIN to preview demos.");
    }
    const preview = await mintDraftPreview(demo, session.user.id, request);
    return NextResponse.json({ success: true, data: { url: preview.url, expiresAt: preview.expiresAt.toISOString() } });
  } catch (error) {
    return handleError(error, "Couldn't start a preview.");
  }
}

/** POST /api/live-demos/[id]/rollback — { releaseId }. */
export async function postRollback(request: Request, { params }: IdParams) {
  try {
    const { demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const body = (await request.json().catch(() => ({}))) as { releaseId?: string };
    if (!body.releaseId) return errorResponse(400, "VALIDATION_ERROR", "releaseId is required.");
    const ok = await rollbackDemo(demo, body.releaseId);
    if (!ok) return errorResponse(404, "NOT_FOUND", "That release isn't one of this demo's.");
    const fresh = await loadOwnedDemo(demo.contentId, demo.ownerId);
    return NextResponse.json({ success: true, data: fresh ? await summarizeDemo(fresh, request) : null });
  } catch (error) {
    return handleError(error, "Couldn't roll back.");
  }
}

/**
 * POST /api/live-demos/[id]/workspace — start the cloud workspace's dev server
 * (the draft then shows it live). Starting a machine costs money, so only an
 * explicit owner action (this, or the AI's garden_demo_run) does it; opening a
 * draft never does.
 */
export async function postWorkspace(request: Request, { params }: IdParams) {
  try {
    const { session, demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    if (!demo.settings.toolchain) return errorResponse(409, "NOT_TOOLCHAIN", "Turn on toolchain mode first.");
    const result = await runInWorkspace(demo, session.user.id, { serve: true });
    if (result.error) return errorResponse(409, "WORKSPACE_UNAVAILABLE", result.error);
    const fresh = await loadOwnedDemo(demo.contentId, demo.ownerId);
    return NextResponse.json({ success: true, data: fresh ? await summarizeDemo(fresh, request) : null });
  } catch (error) {
    return handleError(error, "Couldn't start the cloud workspace.");
  }
}

/** DELETE /api/live-demos/[id]/workspace — pause it now (its files are kept in a snapshot). */
export async function deleteWorkspace(request: Request, { params }: IdParams) {
  try {
    const { session, demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    await runInWorkspace(demo, session.user.id, { stop: true });
    const fresh = await loadOwnedDemo(demo.contentId, demo.ownerId);
    return NextResponse.json({ success: true, data: fresh ? await summarizeDemo(fresh, request) : null });
  } catch (error) {
    return handleError(error, "Couldn't pause the cloud workspace.");
  }
}

/**
 * GET /api/live-demos/slug?name=…&slug=… — suggest or check an address.
 * With `slug`: is it valid and free. With `name` only: a fresh suggestion.
 */
export async function getSlug(request: Request) {
  try {
    await requireAuth();
    const url = new URL(request.url);
    const origin = getDemoOrigin();
    const requested = url.searchParams.get("slug");
    if (requested !== null) {
      const slug = requested.trim().toLowerCase();
      const check = checkDemoSlug(slug);
      const taken = check.valid ? await isDemoSlugTaken(slug) : false;
      return NextResponse.json({
        success: true,
        data: { slug, valid: check.valid, available: check.valid && !taken, reason: taken ? "Another demo already uses this address." : check.reason ?? null, origin },
      });
    }
    const name = url.searchParams.get("name") ?? "";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const slug = buildDemoSlug(name, randomDemoSuffix());
      if (!(await isDemoSlugTaken(slug))) {
        return NextResponse.json({ success: true, data: { slug, valid: true, available: true, reason: null, origin } });
      }
    }
    return errorResponse(409, "SLUG_TAKEN", "Couldn't find a free address; try a different name.");
  } catch (error) {
    return handleError(error, "Couldn't check the address.");
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/live-demos/location?parentId=… — where a new demo created at this
 * "+" target actually goes. A demo never goes inside a demo (owner,
 * 2026-12-05), so a target that is a demo, or inside one, becomes "beside
 * the outermost demo". Answers { id, title, movedBesideDemo }.
 */
export async function getLocation(request: Request) {
  try {
    const session = await requireAuth();
    const raw = new URL(request.url).searchParams.get("parentId");
    let parentId = raw && UUID_RE.test(raw) ? raw : null;
    let movedBesideDemo: string | null = null;
    if (parentId) {
      const owned = await prisma.contentNode.findFirst({
        where: { id: parentId, ownerId: session.user.id, deletedAt: null },
        select: { id: true },
      });
      if (!owned) parentId = null;
    }
    const enclosing = await findEnclosingDemo(parentId);
    if (enclosing) {
      movedBesideDemo = enclosing.title;
      parentId = enclosing.parentId;
    }
    const node = parentId
      ? await prisma.contentNode.findUnique({ where: { id: parentId }, select: { title: true } })
      : null;
    return NextResponse.json({
      success: true,
      data: { id: parentId, title: node ? `“${node.title}”` : "the top level", movedBesideDemo },
    });
  } catch (error) {
    return handleError(error, "Couldn't resolve the location.");
  }
}

/**
 * POST /api/live-demos/[id]/data — { op: "clear" | "save-seed" | "reset" | "delete", database }.
 * Only databases INSIDE the demo (runDemoDataOp refuses any other).
 */
export async function postDemoData(request: Request, { params }: IdParams) {
  try {
    const { session, demo } = await ownedDemoOr404(params);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const body = (await request.json().catch(() => ({}))) as { op?: string; database?: string };
    const op = body.op as DemoDataOp;
    if (!DEMO_DATA_OPS.includes(op) || op === "create") {
      return errorResponse(400, "VALIDATION_ERROR", "op is clear, save-seed, reset or delete.");
    }
    const outcome = await runDemoDataOp(demo, { op, database: body.database }, session.user.id);
    if (!outcome.ok) return errorResponse(409, "REFUSED", outcome.message);
    const fresh = await loadOwnedDemo(demo.contentId, demo.ownerId);
    return NextResponse.json({ success: true, message: outcome.message, data: fresh ? await summarizeDemo(fresh, request) : null });
  } catch (error) {
    return handleError(error, "Couldn't change the demo's data.");
  }
}

/** GET /api/live-demos/overview — the Demos overview (every demo the user owns, last 7 days). */
export async function getOverview() {
  try {
    const session = await requireAuth();
    return NextResponse.json({ success: true, data: await demosOverview(session.user.id) });
  } catch (error) {
    return handleError(error, "Couldn't load the overview.");
  }
}
