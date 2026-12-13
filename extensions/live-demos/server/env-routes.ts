/**
 * Owner-only routes for `.env` items, test accounts and created vendor records
 * (LIVE-DEMOS-PLAN L4). Thin: the rules live in ./env.ts, ./vendor-probe.ts
 * and ./records.ts. No route here returns a value except `reveal`, which is
 * audited.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { prisma } from "@/lib/database/client";
import { findEnclosingDemo } from "@/lib/domain/content/demo-nesting.server";
import type { EnvEdit } from "@/lib/domain/env/entries";
import { envEditorState, revealEnvValue, saveEnvEdits } from "./env";
import { listTestAccounts, saveTestAccounts, type TestAccount } from "./vendor-probe";
import { deleteDemoRecords } from "./records";
import { loadOwnedDemo, patchDemoSettings, planDemoSite } from "./service";
import { resolveDemoActions } from "./actions";
import { isVendorId } from "../lib/vendors";
import type { ResolvedAction } from "../lib/actions";

type IdParams = { params: Promise<{ id: string }> };

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

function handleError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  const isAuth = message === "Unauthorized" || message.toLowerCase().includes("auth");
  return errorResponse(isAuth ? 401 : 500, isAuth ? "UNAUTHORIZED" : "INTERNAL_ERROR", isAuth ? message : fallback);
}

/** GET /api/live-demos/env/[id] — names, masked hints, pins, and the demos it serves. */
export async function getEnv(_request: Request, { params }: IdParams) {
  try {
    const session = await requireAuth();
    const { id } = await params;
    const state = await envEditorState(session.user.id, id);
    if (!state) return errorResponse(404, "NOT_FOUND", ".env not found.");
    return NextResponse.json({ success: true, data: state });
  } catch (error) {
    return handleError(error, "Couldn't load the .env.");
  }
}

/** PATCH /api/live-demos/env/[id] — `{ edits: [{ name, value?, renameFrom?, remove? }] }`. */
export async function patchEnv(request: Request, { params }: IdParams) {
  try {
    const session = await requireAuth();
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as { edits?: unknown };
    if (!Array.isArray(body.edits) || body.edits.length === 0 || body.edits.length > 100) {
      return errorResponse(400, "VALIDATION_ERROR", "edits is a list of { name, value?, renameFrom?, remove? }.");
    }
    const edits: EnvEdit[] = [];
    for (const raw of body.edits as Array<Record<string, unknown>>) {
      if (!raw || typeof raw.name !== "string") return errorResponse(400, "VALIDATION_ERROR", "Every edit needs a name.");
      edits.push({
        name: raw.name,
        value: typeof raw.value === "string" ? raw.value : undefined,
        renameFrom: typeof raw.renameFrom === "string" ? raw.renameFrom : undefined,
        remove: raw.remove === true,
      });
    }
    const outcome = await saveEnvEdits(session.user.id, id, edits);
    if (!outcome.ok) return errorResponse(outcome.error === "This .env wasn't found." ? 404 : 400, "VALIDATION_ERROR", outcome.error ?? "Couldn't save.");
    return NextResponse.json({ success: true, data: outcome });
  } catch (error) {
    return handleError(error, "Couldn't save the .env.");
  }
}

/** POST /api/live-demos/env/[id]/reveal — `{ name }` → that one value. Written to the audit log (name only). */
export async function postEnvReveal(request: Request, { params }: IdParams) {
  try {
    const session = await requireAuth();
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as { name?: unknown };
    if (typeof body.name !== "string") return errorResponse(400, "VALIDATION_ERROR", "name is required.");
    const result = await revealEnvValue(session.user.id, id, body.name, request);
    if (!result.value) return errorResponse(404, "NOT_FOUND", result.error ?? "No such entry.");
    return NextResponse.json({ success: true, data: { value: result.value } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleError(error, "Couldn't reveal the value.");
  }
}

/**
 * PUT /api/live-demos/[id]/env-links — `{ envIds: [...] }`: the `.env` items
 * OUTSIDE the demo its actions may also read (V11). Owner UI only — no AI or
 * MCP tool writes this list.
 */
export async function putDemoEnvLinks(request: Request, { params }: IdParams) {
  try {
    const session = await requireAuth();
    const { id } = await params;
    const demo = await loadOwnedDemo(id, session.user.id);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const body = (await request.json().catch(() => ({}))) as { envIds?: unknown };
    const ids = Array.isArray(body.envIds) ? [...new Set(body.envIds.filter((v): v is string => typeof v === "string"))] : null;
    if (!ids || ids.length > 5) return errorResponse(400, "VALIDATION_ERROR", "envIds is a list of up to 5 .env ids.");
    const found = await prisma.contentNode.findMany({ where: { id: { in: ids }, ownerId: session.user.id, contentType: "env", deletedAt: null }, select: { id: true, title: true } });
    if (found.length !== ids.length) return errorResponse(404, "NOT_FOUND", "One of those isn't a .env you own.");
    for (const env of found) {
      const enclosing = await findEnclosingDemo(env.id);
      // A .env inside ANOTHER demo belongs to that demo (D40: zero crossover).
      if (enclosing && enclosing.id !== demo.contentId) return errorResponse(409, "CONFLICT", `"${env.title}" is inside another demo; move it out first.`);
    }
    await patchDemoSettings(demo, { linkedEnvIds: ids });
    return NextResponse.json({ success: true, data: { linkedEnvIds: ids } });
  } catch (error) {
    return handleError(error, "Couldn't link the .env.");
  }
}

/** POST /api/live-demos/[id]/records — `{ eventIds }`: delete those records from the vendor test account (V9). */
export async function postDeleteRecords(request: Request, { params }: IdParams) {
  try {
    const session = await requireAuth();
    const { id } = await params;
    const demo = await loadOwnedDemo(id, session.user.id);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const body = (await request.json().catch(() => ({}))) as { eventIds?: unknown };
    const eventIds = Array.isArray(body.eventIds) ? body.eventIds.filter((v): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)) : [];
    if (eventIds.length === 0) return errorResponse(400, "VALIDATION_ERROR", "eventIds lists the records to delete.");
    // The key comes from the action that made the record: the file as it stands, then the release.
    const state = await resolveDemoActions(demo, await planDemoSite(demo));
    const release = demo.currentReleaseId ? await prisma.demoRelease.findUnique({ where: { id: demo.currentReleaseId }, select: { manifest: true } }) : null;
    const released = (release?.manifest as { actions?: ResolvedAction[] } | null)?.actions ?? [];
    const actions = [...state.actions, ...released.filter((r) => !state.actions.some((a) => a.alias === r.alias))];
    return NextResponse.json({ success: true, data: await deleteDemoRecords(demo, eventIds, actions) });
  } catch (error) {
    return handleError(error, "Couldn't delete the records.");
  }
}

/** GET /api/live-demos/test-accounts — the signed-in user's list. */
export async function getTestAccounts() {
  try {
    const session = await requireAuth();
    return NextResponse.json({ success: true, data: await listTestAccounts(session.user.id) });
  } catch (error) {
    return handleError(error, "Couldn't load test accounts.");
  }
}

/** PUT /api/live-demos/test-accounts — replace the list. Settings UI only; never written by AI. */
export async function putTestAccounts(request: Request) {
  try {
    const session = await requireAuth();
    const body = (await request.json().catch(() => ({}))) as { accounts?: unknown };
    if (!Array.isArray(body.accounts) || body.accounts.length > 50) return errorResponse(400, "VALIDATION_ERROR", "accounts is a list of { vendor, accountId, label }.");
    const accounts: TestAccount[] = [];
    for (const raw of body.accounts as Array<Record<string, unknown>>) {
      if (!raw || !isVendorId(raw.vendor) || typeof raw.accountId !== "string") return errorResponse(400, "VALIDATION_ERROR", "Every account needs a vendor and an account id.");
      accounts.push({ vendor: raw.vendor, accountId: raw.accountId.trim(), label: typeof raw.label === "string" ? raw.label : "", addedAt: typeof raw.addedAt === "string" ? raw.addedAt : new Date().toISOString() });
    }
    await saveTestAccounts(session.user.id, accounts);
    return NextResponse.json({ success: true, data: await listTestAccounts(session.user.id) });
  } catch (error) {
    return handleError(error, "Couldn't save test accounts.");
  }
}
