/**
 * The Live Demo gateway (LIVE-DEMOS-PLAN §6, L3; D35).
 *
 * Served ON the demo's own host, under `/_dg/`:
 *   GET  /_dg/sdk.js         the SDK (`dg.call`, `dg.track`, `dg.chat`)
 *   GET  /_dg/format.js      chat formatting (marked + DOMPurify), loaded by the SDK on demand
 *   POST /_dg/api/<action>   run one of the demo's actions
 *   POST /_dg/track          a custom event
 *
 * Same origin as the page, so there is no CORS, and the demo is named by the
 * Host header — one demo can never call another's actions. The gateway never
 * reads a DG session (the only cookie it reads is the demo's own visitor id).
 *
 * Every call, in order: the demo is servable (live, unexpired, unpaused, the
 * global kill off — drafts: the owner's token) → the action exists in the
 * release (drafts: in the file as it stands) → it isn't switched off → the
 * body fits → limits (per visitor per action, per demo per hour) → the
 * database is still INSIDE the demo (`demoOwnsDatabase`) → run → log a
 * `DemoEvent`. Pinned by `pnpm demos:gateway:check`.
 *
 * L4: email / workflow / vendor actions run in ./outbound.ts after the same
 * shared checks; POST /_dg/hooks/<name> (inbound webhooks) runs in ./hooks.ts.
 * L5: an `ai` action streams from ./assistant.ts; its tools call back into
 * `runFencedAction` below, so a tool call passes the same switch, fence,
 * limit and event log as the page calling that action itself.
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting/service";
import { notifyOwnersInBackground } from "@/lib/infrastructure/email/owner-alerts";
import { loadTable, loadRowPage } from "@/lib/domain/data/server/queries";
import { createRows, writeCells } from "@/lib/domain/data/server/mutations";
import type { DataView } from "@/lib/domain/data";
import {
  DG_API_PREFIX,
  DG_SDK_PATH,
  DG_FORMAT_PATH,
  DG_TRACK_PATH,
  GATEWAY_LIMITS,
  gatewayCellOut,
  gatewayInsertCells,
  isDatabaseKind,
  isDemoActionAlias,
  type GatewayColumn,
  type GatewayOutcome,
  type ResolvedAction,
} from "../lib/actions";
import { DEMO_SDK_JS } from "../lib/sdk";
import { DEMO_FORMAT_JS } from "../lib/chat-format.generated";
import type { DemoHostMatch } from "../lib/host";
import { demoServability } from "../lib/servability";
import type { DemoSettings } from "../lib/demo-settings";
import { areDemosDisabled } from "./config";
import { loadDraftDemo, loadLiveDemo, requestIpHash, visitorFor } from "./demo-lookup";
import { demoOwnsDatabase, resolveDemoActions } from "./actions";
import { planDemoSite } from "./service";
import { DG_HOOKS_PREFIX, type ResolvedHook } from "../lib/outbound";
import { logVendorRecord, runEmail, runVendor, runWorkflow, type RunResult } from "./outbound";
import { serveDemoHook } from "./hooks";
import { serveAssistant } from "./assistant";
import { isAssistantToolAction } from "../lib/assistant";

interface GatewayDemo {
  contentId: string;
  ownerId: string;
  slug: string;
  draft: boolean;
  actions: ResolvedAction[];
  hooks: ResolvedHook[];
  settings: DemoSettings;
}

function json(status: number, body: unknown, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", ...extra },
  });
}

function logEvent(demo: GatewayDemo, kind: "action" | "track", path: string, request: Request, visitorId: string, outcome: GatewayOutcome, reason?: string, latencyMs?: number): void {
  prisma.demoEvent
    .create({
      data: {
        demoId: demo.contentId,
        kind,
        path: path.slice(0, 512),
        visitorId,
        ipHash: requestIpHash(request),
        outcome,
        reason: reason?.slice(0, 255) ?? null,
        draft: demo.draft,
        latencyMs: latencyMs ?? null,
      },
    })
    .catch(() => undefined);
}

/** The demo behind this host, or the refusal to send. */
async function resolveGatewayDemo(match: DemoHostMatch): Promise<{ demo?: GatewayDemo; refusal?: { status: number; error: string } }> {
  if (match.kind === "live" && match.slug) {
    const demo = await loadLiveDemo(match.slug);
    if (!demo) return { refusal: { status: 404, error: "No demo here." } };
    const state = demoServability(demo, new Date(), areDemosDisabled());
    if (!state.servable) {
      const error = state.reason === "expired" ? "This demo has ended." : state.reason === "paused" ? "This demo is paused." : "This demo isn't available.";
      return { refusal: { status: state.reason === "expired" ? 410 : 503, error } };
    }
    return { demo: { contentId: demo.contentId, ownerId: demo.ownerId, slug: demo.slug, draft: false, actions: demo.actions, hooks: demo.hooks, settings: demo.settings } };
  }
  if (match.kind === "draft" && match.token) {
    const demo = await loadDraftDemo(match.token);
    if (!demo) return { refusal: { status: 404, error: "This draft link has lapsed. Open the demo in the garden for a fresh one." } };
    // The global kill covers the backend for drafts too.
    if (areDemosDisabled()) return { refusal: { status: 503, error: "Demos are switched off." } };
    // Drafts run the actions file AS IT STANDS, so the owner sees a change before publishing it.
    const state = await resolveDemoActions(demo, await planDemoSite(demo));
    return {
      demo: { contentId: demo.contentId, ownerId: demo.ownerId, slug: demo.slug, draft: true, actions: state.errors.length ? [] : state.actions, hooks: state.errors.length ? [] : state.hooks, settings: demo.settings },
      ...(state.errors.length ? { refusal: { status: 409, error: `garden.actions.json has problems: ${state.errors.join(" ")}` } } : {}),
    };
  }
  return { refusal: { status: 404, error: "No demo here." } };
}

/** Over its limits? Each window trips once per hour into an owner email naming the demo. */
async function overLimit(demo: GatewayDemo, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const result = await consumeRateLimit({ key, limit, windowSeconds, quiet: true });
  if (result.ok) return false;
  const alert = await consumeRateLimit({ key: `demo-gw-alert:${demo.contentId}`, limit: 1, windowSeconds: 3600, quiet: true });
  if (alert.ok) {
    notifyOwnersInBackground({
      kind: "demo_rate_limited",
      subject: "A Live Demo hit its limits",
      heading: "A Live Demo is being rate limited",
      paragraphs: [
        `Calls to the demo "${demo.slug}" went over its limits and are being refused (429).`,
        "If this isn't a pitch in progress, pause the demo from its Live Demo tab. The Demos overview in the Live Demos settings lists the busiest visitors.",
      ],
      triggeredByUserId: demo.ownerId,
    });
  }
  return true;
}

/** Many server errors in ten minutes → one owner email an hour. */
async function noteError(demo: GatewayDemo): Promise<void> {
  const spike = await consumeRateLimit({ key: `demo-gw-errors:${demo.contentId}`, limit: 20, windowSeconds: 600, quiet: true });
  if (spike.ok) return;
  const alert = await consumeRateLimit({ key: `demo-gw-error-alert:${demo.contentId}`, limit: 1, windowSeconds: 3600, quiet: true });
  if (alert.ok) {
    notifyOwnersInBackground({
      kind: "demo_errors",
      subject: "A Live Demo's backend is failing",
      heading: "A Live Demo's actions are failing",
      paragraphs: [`More than 20 calls to the demo "${demo.slug}" failed in ten minutes. Check its actions in the Live Demo tab.`],
      triggeredByUserId: demo.ownerId,
    });
  }
}

async function readBody(request: Request): Promise<{ body?: unknown; error?: string }> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > GATEWAY_LIMITS.maxBodyBytes) return { error: "The request is too large." };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > GATEWAY_LIMITS.maxBodyBytes) return { error: "The request is too large." };
  if (!text.trim()) return { body: {} };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: "Send JSON." };
  }
}

async function runRead(demo: GatewayDemo, action: ResolvedAction, visitorId: string): Promise<RunResult> {
  const table = await loadTable(action.databaseId);
  if (!table) return { status: 409, body: { error: "This action's database is gone." }, outcome: "error", reason: "database missing" };
  const byKey = new Map(table.columns.filter((c) => !c.deletedAt).map((c) => [c.key, c]));
  const missing = action.fields.filter((f) => !byKey.has(f.columnKey)).map((f) => f.field);
  if (missing.length) {
    return { status: 409, body: { error: `The column behind ${missing.map((m) => `"${m}"`).join(", ")} was removed from the database.` }, outcome: "error", reason: "column removed" };
  }
  let view: DataView | null = null;
  if (action.viewId) {
    const saved = table.views.find((v) => v.id === action.viewId);
    if (!saved) return { status: 409, body: { error: "This action's saved view was deleted." }, outcome: "error", reason: "view removed" };
    view = { filters: saved.filters, sorts: saved.sorts } as unknown as DataView;
  }
  let rowIds: string[] | undefined;
  if (action.rows === "visitor") {
    const mine = await prisma.dataRow.findMany({
      where: { tableId: action.databaseId, deletedAt: null, draftedBy: "demo", draftedByRef: visitorId },
      select: { id: true },
      take: 1000,
    });
    // No rows of their own: an empty list — never fall through to "all rows".
    if (mine.length === 0) return { status: 200, body: { rows: [], total: 0 }, outcome: "ok" };
    rowIds = mine.map((r) => r.id);
  }
  const live = [...byKey.values()];
  const page = await loadRowPage({ tableId: action.databaseId, view, columns: live, cursor: null, limit: action.limit, rowIds });
  const rows = page.rows.map((row) => {
    const out: Record<string, unknown> = { id: row.id };
    for (const f of action.fields) {
      const column = byKey.get(f.columnKey) as unknown as GatewayColumn;
      out[f.field] = gatewayCellOut(column, (row.data as Record<string, unknown>)[f.columnKey], row);
    }
    return out;
  });
  return { status: 200, body: { rows, total: page.total }, outcome: "ok" };
}

async function runInsert(demo: GatewayDemo, action: ResolvedAction, body: unknown, visitorId: string): Promise<RunResult> {
  const table = await loadTable(action.databaseId);
  if (!table) return { status: 409, body: { error: "This action's database is gone." }, outcome: "error", reason: "database missing" };
  const live = table.columns.filter((c) => !c.deletedAt);
  const byKey = new Map<string, GatewayColumn>(live.map((c) => [c.key, c as unknown as GatewayColumn]));
  const { cells, errors } = gatewayInsertCells(action, byKey, body);
  if (errors.length) return { status: 400, body: { error: errors.join(" "), errors }, outcome: "denied", reason: "invalid input" };
  // Stamped as a visitor's row (authorship.ts "demo"): never counted as AI-drafted.
  const [rowId] = await createRows(action.databaseId, live, 1, demo.ownerId, null, { kind: "demo", ref: visitorId });
  const result = await writeCells(
    action.databaseId,
    live,
    Object.entries(cells).map(([columnKey, value]) => ({ rowId, columnKey, value })),
  );
  if (!result.ok) return { status: 500, body: { error: "The row couldn't be saved." }, outcome: "error", reason: "write failed" };
  return { status: 201, body: { ok: true, id: rowId }, outcome: "ok" };
}

/**
 * The fence, then the run. Only database kinds HAVE a database; a workflow
 * action re-checks its own fence (demoOwnsWorkflow) in runWorkflow, and
 * email / vendor touch no item.
 */
async function runFencedAction(demo: GatewayDemo, action: ResolvedAction, body: unknown, visitorId: string): Promise<RunResult> {
  if (isDatabaseKind(action.kind) && !(await demoOwnsDatabase(demo, action.databaseId))) {
    return { status: 403, body: { error: "This action's database isn't inside the demo any more." }, outcome: "denied", reason: "database outside the demo" };
  }
  return action.kind === "db.read"
    ? await runRead(demo, action, visitorId)
    : action.kind === "db.insert"
      ? await runInsert(demo, action, body, visitorId)
      : action.kind === "email"
        ? await runEmail(demo, action, body, visitorId)
        : action.kind === "workflow"
          ? await runWorkflow(demo, action, body, visitorId)
          : await runVendor(demo, action, body);
}

/** An assistant's tool call: only read-only actions of this release, with every page-call check. */
async function runToolForAssistant(demo: GatewayDemo, alias: string, body: unknown, request: Request, visitorId: string, ipKey: string): Promise<RunResult> {
  const action = demo.actions.find((a) => a.alias === alias);
  let result: RunResult;
  if (!action || !isAssistantToolAction(action)) {
    result = { status: 403, body: { error: "Not a tool this assistant may use." }, outcome: "denied", reason: "not an assistant tool" };
  } else if (demo.settings.actionsDisabled.includes(alias)) {
    result = { status: 403, body: { error: `The action "${alias}" is switched off.` }, outcome: "denied", reason: "switched off" };
  } else if (await overLimit(demo, `demo-gw:${demo.contentId}:${alias}:${ipKey}`, GATEWAY_LIMITS.perVisitorPerMinute[action.kind], 60)) {
    result = { status: 429, body: { error: "Too many lookups. Wait a minute." }, outcome: "limited", reason: "visitor limit (assistant tool)" };
  } else {
    result = await runFencedAction(demo, action, body, visitorId);
  }
  logEvent(demo, "action", alias, request, visitorId, result.outcome, result.reason ? `assistant tool: ${result.reason}` : "assistant tool", result.latencyMs);
  return result;
}

/** Entry point from `serveDemoRequest` for every `/_dg/…` path. */
export async function serveGatewayRequest(request: Request, match: DemoHostMatch): Promise<Response> {
  const pathname = new URL(request.url).pathname;
  const method = request.method.toUpperCase();

  if (pathname === DG_SDK_PATH) {
    if (method !== "GET" && method !== "HEAD") return json(405, { error: "Use GET." }, { Allow: "GET, HEAD" });
    return new Response(method === "HEAD" ? null : DEMO_SDK_JS, {
      status: 200,
      headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
    });
  }

  if (pathname === DG_FORMAT_PATH) {
    if (method !== "GET" && method !== "HEAD") return json(405, { error: "Use GET." }, { Allow: "GET, HEAD" });
    return new Response(method === "HEAD" ? null : DEMO_FORMAT_JS, {
      status: 200,
      headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" },
    });
  }

  if (pathname.startsWith(DG_HOOKS_PREFIX)) {
    if (method !== "POST") return json(405, { error: "Use POST." }, { Allow: "POST" });
    const name = decodeURIComponent(pathname.slice(DG_HOOKS_PREFIX.length));
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) return json(404, { error: "No such hook." });
    try {
      const resolved = await resolveGatewayDemo(match);
      if (!resolved.demo || resolved.refusal) return json(resolved.refusal?.status ?? 404, { error: resolved.refusal?.error ?? "No demo here." });
      return await serveDemoHook(request, resolved.demo, name);
    } catch (error) {
      logger.warn({ layer: "content", event: "live-demos:hook_failed", summary: "demo hook failed", error });
      return json(500, { error: "Something went wrong." });
    }
  }

  const isTrack = pathname === DG_TRACK_PATH;
  const alias = pathname.startsWith(DG_API_PREFIX) ? decodeURIComponent(pathname.slice(DG_API_PREFIX.length)) : null;
  if (!isTrack && alias === null) return json(404, { error: "Not found." });
  if (method !== "POST") return json(405, { error: "Use POST." }, { Allow: "POST" });

  try {
    const resolved = await resolveGatewayDemo(match);
    const visitor = resolved.demo?.draft ? { id: "owner-draft", isNew: false } : visitorFor(request);
    if (!resolved.demo || (resolved.refusal && !isTrack)) {
      if (resolved.demo) logEvent(resolved.demo, "action", alias ?? "", request, visitor.id, "error", "actions file");
      return json(resolved.refusal?.status ?? 404, { error: resolved.refusal?.error ?? "No demo here." });
    }
    const demo = resolved.demo;
    const ipKey = requestIpHash(request) ?? visitor.id;

    if (await overLimit(demo, `demo-gw-demo:${demo.contentId}`, GATEWAY_LIMITS.perDemoPerHour, 3600)) {
      logEvent(demo, isTrack ? "track" : "action", alias ?? "track", request, visitor.id, "limited", "demo hourly limit");
      return json(429, { error: "This demo is busy. Try again in a little while." }, { "Retry-After": "60" });
    }

    if (isTrack) {
      const { body } = await readBody(request);
      const name = typeof (body as { name?: unknown })?.name === "string" ? String((body as { name: string }).name).trim().slice(0, 64) : "";
      if (!name || /[\u0000-\u001f\u007f]/.test(name)) return json(400, { error: "A track event needs a name." });
      if (await overLimit(demo, `demo-gw-track:${demo.contentId}:${ipKey}`, GATEWAY_LIMITS.trackPerVisitorPerMinute, 60)) {
        return json(429, { error: "Too many events." }, { "Retry-After": "60" });
      }
      logEvent(demo, "track", name, request, visitor.id, "ok");
      return new Response(null, { status: 204 });
    }

    if (!alias || !isDemoActionAlias(alias)) {
      logEvent(demo, "action", alias ?? "", request, visitor.id, "denied", "unknown action");
      return json(404, { error: `No action called "${alias}".` });
    }
    const action = demo.actions.find((a) => a.alias === alias);
    if (!action) {
      logEvent(demo, "action", alias, request, visitor.id, "denied", "unknown action");
      return json(404, { error: `No action called "${alias}" in this demo${demo.draft ? "'s garden.actions.json" : "'s published release"}.` });
    }
    if (demo.settings.actionsDisabled.includes(alias)) {
      logEvent(demo, "action", alias, request, visitor.id, "denied", "switched off");
      return json(403, { error: `The action "${alias}" is switched off.` });
    }
    const { body, error } = await readBody(request);
    if (error) {
      logEvent(demo, "action", alias, request, visitor.id, "denied", error);
      return json(error === "Send JSON." ? 400 : 413, { error });
    }
    if (await overLimit(demo, `demo-gw:${demo.contentId}:${alias}:${ipKey}`, GATEWAY_LIMITS.perVisitorPerMinute[action.kind], 60)) {
      logEvent(demo, "action", alias, request, visitor.id, "limited", "visitor limit");
      return json(429, { error: "Too many requests. Wait a minute and try again." }, { "Retry-After": "60" });
    }
    const withVisitorCookie = (response: Response): Response => {
      if (visitor.isNew && !demo.draft) {
        const secure = new URL(request.url).protocol === "https:";
        response.headers.append("Set-Cookie", `dg_v=${visitor.id}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`);
      }
      return response;
    };

    // L5: the assistant logs its own event per reply (with its cost) and streams.
    if (action.kind === "ai") {
      return withVisitorCookie(
        await serveAssistant(demo, action, body, { id: visitor.id, ipHash: requestIpHash(request) }, {
          runAction: (toolAlias, toolBody) => runToolForAssistant(demo, toolAlias, toolBody, request, visitor.id, ipKey),
        }),
      );
    }

    // The fence, on every call: a database moved out of the demo stops answering.
    const result = await runFencedAction(demo, action, body, visitor.id);
    logEvent(demo, "action", alias, request, visitor.id, result.outcome, result.reason, result.latencyMs);
    if (result.record) logVendorRecord(demo, alias, result.record);
    if (result.outcome === "error") await noteError(demo);
    return withVisitorCookie(json(result.status, result.body));
  } catch (error) {
    logger.warn({ layer: "content", event: "live-demos:gateway_failed", summary: "demo gateway call failed", error });
    return json(500, { error: "Something went wrong. Try again in a moment." });
  }
}
