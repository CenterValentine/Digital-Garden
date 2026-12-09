/**
 * Inbound webhooks on the demo host: POST /_dg/hooks/<name> (LIVE-DEMOS-PLAN
 * §15.6, L4). A vendor (Stripe, Calendly, Zendesk, a Flow) calls the demo; the
 * hook writes a row into a database INSIDE the demo, or runs a workflow inside
 * it. Nothing else.
 *
 * Order, per the plan's rules: read the RAW body → verify the signature with
 * the `.env` secret (before anything parses the payload) → claim the event id
 * (`DemoEvent.dedupeKey`, unique per demo) → the fence (target still inside
 * the demo) → write or dispatch. A failed write releases the claim so the
 * vendor's retry can land.
 */

import { prisma } from "@/lib/database/client";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting/service";
import { loadTable } from "@/lib/domain/data/server/queries";
import { createRows, writeCells } from "@/lib/domain/data/server/mutations";
import { gatewayInsertCells, type GatewayColumn } from "../lib/actions";
import { PER_APP_VERIFIERS, readEventPath, type ResolvedHook } from "../lib/outbound";
import { verifyWebhook, webhookEventId } from "../lib/verifiers";
import { readDemoSecret } from "./env";
import { demoOwnsDatabase, demoOwnsWorkflow } from "./actions";
import type { OutboundDemo } from "./outbound";

/** Webhook bodies are bigger than form posts (a Stripe event is a few KB; a Zendesk ticket more). */
export const HOOK_MAX_BODY_BYTES = 256 * 1024;
export const HOOK_PER_MINUTE = 120;

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}

function logHook(demo: OutboundDemo, name: string, outcome: string, reason?: string): Promise<unknown> {
  return prisma.demoEvent
    .create({ data: { demoId: demo.contentId, kind: "hook", path: name, outcome, reason: reason?.slice(0, 255) ?? null, draft: demo.draft } })
    .catch(() => null);
}

export async function serveDemoHook(request: Request, demo: OutboundDemo & { hooks: ResolvedHook[] }, name: string): Promise<Response> {
  const hook = demo.hooks.find((h) => h.name === name);
  if (!hook) {
    void logHook(demo, name.slice(0, 64), "denied", "unknown hook");
    return reply(404, { error: "No such hook." });
  }
  if (PER_APP_VERIFIERS.includes(hook.verifier)) {
    // HubSpot / Intercom sign per APP and send every account's events to one URL (V6): they arrive through the vendor receiver, not here.
    return reply(404, { error: `${hook.verifier} events arrive through the vendor receiver, not a per-demo URL.` });
  }
  const limited = await consumeRateLimit({ key: `demo-hook:${demo.contentId}:${name}`, limit: HOOK_PER_MINUTE, windowSeconds: 60, quiet: true });
  if (!limited.ok) {
    void logHook(demo, name, "limited", "hook rate limit");
    return reply(429, { error: "Too many events." });
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > HOOK_MAX_BODY_BYTES) return reply(413, { error: "Too large." });
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > HOOK_MAX_BODY_BYTES) return reply(413, { error: "Too large." });

  // Rule 5: verify before anything reads the payload.
  const secret = await readDemoSecret(demo, hook.secret);
  if (!secret.value) {
    void logHook(demo, name, "error", `secret: ${secret.error ?? "missing"}`);
    return reply(503, { error: "This hook isn't set up yet." });
  }
  const verified = verifyWebhook({ verifier: hook.verifier, secret: secret.value, rawBody, headers: request.headers, publicUrl: request.url, method: request.method, header: hook.header });
  if (!verified.ok) {
    void logHook(demo, name, "denied", `signature: ${verified.reason ?? "bad"}`);
    return reply(401, { error: "Signature check failed." });
  }

  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    // Signed but not JSON: Zendesk / Flows may send form bodies. Keep the text for a workflow; a database hook needs JSON.
    event = hook.databaseId ? undefined : { raw: rawBody.slice(0, 10_000) };
  }
  if (event === undefined) {
    void logHook(demo, name, "denied", "body isn't JSON");
    return reply(400, { error: "Send JSON." });
  }

  // Rule 3: one write per vendor event id. The unique index is the lock.
  const dedupeKey = `${name}:${webhookEventId(hook.verifier, rawBody, request.headers, event)}`.slice(0, 128);
  const started = Date.now();
  // Retries are normal (vendors resend until they see a 2xx): answer them without tripping
  // the database error log. The unique index below still settles a true race.
  const seen = await prisma.demoEvent.findFirst({ where: { demoId: demo.contentId, dedupeKey }, select: { id: true } });
  if (seen) return reply(200, { ok: true, duplicate: true });
  let claim: { id: string };
  try {
    claim = await prisma.demoEvent.create({
      data: { demoId: demo.contentId, kind: "hook", path: name, outcome: "ok", draft: demo.draft, dedupeKey },
      select: { id: true },
    });
  } catch (error) {
    // P2002 = this event id already landed: a retry or a replay. Anything else is ours to report.
    if ((error as { code?: string }).code === "P2002") return reply(200, { ok: true, duplicate: true });
    throw error;
  }
  const release = (reason: string, outcome = "error") =>
    prisma.demoEvent.update({ where: { id: claim.id }, data: { outcome, reason: reason.slice(0, 255), dedupeKey: null, latencyMs: Date.now() - started } }).catch(() => undefined);

  if (hook.workflowId) {
    if (!(await demoOwnsWorkflow(demo, hook.workflowId))) {
      await release("workflow outside the demo", "denied");
      return reply(403, { error: "This hook's workflow isn't inside the demo any more." });
    }
    // Loaded on use: the workflows module pulls in the editor schema.
    const { dispatchWorkflowFromContent, isDispatchFailure } = await import("@/extensions/workflows/server/dispatch");
    const result = await dispatchWorkflowFromContent(demo.ownerId, hook.workflowId, { source: "live-demo-hook", demo: demo.slug, hook: name, draft: demo.draft, event });
    if (isDispatchFailure(result)) {
      await release(`${result.code}: ${result.message}`);
      // A 5xx asks the vendor to retry; a disabled or invalid workflow won't fix itself, so 200 stops the retries.
      return reply(result.code === "ENGINE_ERROR" ? 502 : 200, { ok: false });
    }
    await prisma.demoEvent.update({ where: { id: claim.id }, data: { latencyMs: Date.now() - started } }).catch(() => undefined);
    return reply(200, { ok: true });
  }

  if (!hook.databaseId || !(await demoOwnsDatabase(demo, hook.databaseId))) {
    await release("database outside the demo", "denied");
    return reply(403, { error: "This hook's database isn't inside the demo any more." });
  }
  const table = await loadTable(hook.databaseId);
  if (!table) {
    await release("database missing");
    return reply(200, { ok: false });
  }
  const live = table.columns.filter((c) => !c.deletedAt);
  const byKey = new Map<string, GatewayColumn>(live.map((c) => [c.key, c as unknown as GatewayColumn]));
  const fields = hook.columns.map((c) => ({ field: c.columnName, columnKey: c.columnKey, columnName: c.columnName, type: c.type }));
  const body: Record<string, unknown> = {};
  for (const c of hook.columns) {
    const value = readEventPath(event, c.path);
    if (value !== undefined && value !== null && value !== "") body[c.columnName] = value;
  }
  const { cells, errors } = gatewayInsertCells({ fields }, byKey, body);
  if (errors.length) {
    // The event can't map (a missing path, a bad type): retrying sends the same event, so stop it with 200.
    await release(`mapping: ${errors.join(" ")}`, "denied");
    return reply(200, { ok: false });
  }
  const [rowId] = await createRows(hook.databaseId, live, 1, demo.ownerId, null, { kind: "demo", ref: `hook:${name}` });
  const written = await writeCells(hook.databaseId, live, Object.entries(cells).map(([columnKey, value]) => ({ rowId, columnKey, value })));
  if (!written.ok) {
    await release("write failed");
    return reply(500, { error: "Couldn't save." });
  }
  await prisma.demoEvent.update({ where: { id: claim.id }, data: { latencyMs: Date.now() - started } }).catch(() => undefined);
  return reply(200, { ok: true });
}
