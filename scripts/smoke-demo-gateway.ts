/**
 * Live smoke for the Live Demo gateway and demo databases (LIVE-DEMOS-PLAN L3),
 * against the LOCAL database, through `serveDemoRequest` exactly as the demo
 * host route calls it (Host header → `/_dg/…`). No server needed.
 *
 * Builds a throwaway demo with a database, an actions file and a release,
 * calls the gateway as visitors would, checks every refusal on the way, and
 * deletes everything it made.
 *
 *   DATABASE_URL=<local> STORAGE_ENCRYPTION_KEY=<local> pnpm demos:gateway:smoke
 *
 * Pass those two alone (never load .env.local wholesale: it also names production).
 * L4 adds a .env inside the demo (encrypted with STORAGE_ENCRYPTION_KEY), outbound
 * refusals that never leave the machine, and a Stripe-signed inbound hook.
 * Seeds need the owner's storage; without it those two checks are skipped, not failed.
 */

import { prisma } from "../lib/database/client";
import { withTrace } from "../lib/core/logger/context";
import { serveDemoRequest } from "../extensions/live-demos/server/host";
import { loadOwnedDemo, planDemoSite, patchDemoSettings, setDemoPaused, setDemoExpiry, mintDraftPreview, summarizeDemo } from "../extensions/live-demos/server/service";
import { resolveDemoActions } from "../extensions/live-demos/server/actions";
import { runDemoDataOp } from "../extensions/live-demos/server/demo-data";
import { forgetDemoSlug } from "../extensions/live-demos/server/cache";
import { demosOverview } from "../extensions/live-demos/server/overview";
import { applyLinkedSchema } from "../lib/domain/data/server/linked-schema";
import { DEMO_ACTIONS_FILE } from "../extensions/live-demos/lib/actions";
import { emptyEnvPayloadCreate, sealEnvSecrets, openEnvSecrets } from "../lib/domain/env/server/secrets";
import { demoEnvSources, revealEnvValue, saveEnvEdits } from "../extensions/live-demos/server/env";
import { signForTest } from "../extensions/live-demos/lib/verifiers";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
type MockStreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never;
import { serveAssistant } from "../extensions/live-demos/server/assistant";
import type { RunResult } from "../extensions/live-demos/server/outbound";
import { listDemoTranscripts, readDemoTranscript, deleteDemoTranscript, sweepDemoData } from "../extensions/live-demos/server/transcripts";
import { listConversations, getConversation } from "../lib/features/conversations/service";

const dbHost = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (!["localhost", "127.0.0.1"].includes(dbHost)) {
  console.error("smoke-demo-gateway — refusing: a local DATABASE_URL is required");
  process.exit(1);
}
// A made-up demo origin: every request below is addressed to it (read per call, not at import).
process.env.LIVE_DEMOS_ORIGIN = "demos.gateway-smoke.test";
delete process.env.LIVE_DEMOS_DISABLED;

let passes = 0;
let failures = 0;
let skips = 0;
function check(ok: boolean, label: string, detail?: unknown) {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `  [${JSON.stringify(detail)?.slice(0, 400)}]`}`);
}
function skip(label: string, why: string) {
  skips += 1;
  console.log(`SKIP ${label}  (${why})`);
}
const settle = () => new Promise((r) => setTimeout(r, 400));

async function main() {
  const owner = await prisma.user.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!owner) throw new Error("no user in the local database");
  const ownerId = owner.id;
  const stamp = Date.now();
  const slug = `gw-smoke-${stamp.toString(36)}`;
  const origin = process.env.LIVE_DEMOS_ORIGIN;
  const liveHost = `${slug}.${origin}`;

  const holder = await prisma.contentNode.create({
    data: { ownerId, title: `Gateway smoke ${stamp}`, slug: `gateway-smoke-${stamp}`, contentType: "folder", folderPayload: { create: { viewMode: "list", viewPrefs: {} } } },
    select: { id: true },
  });
  const rateKeys: string[] = [];
  // L4 kill switches this run flips: their rows as found, restored in finally.
  const switchKeys = ["liveDemos.vendor.stripe", "liveDemos.emailActions", "liveDemos.assistant", "liveDemos.assistantDailyUsd"];
  const switchRows = await prisma.platformSetting.findMany({ where: { key: { in: switchKeys } } });

  try {
    const demoNode = await prisma.contentNode.create({
      data: {
        ownerId,
        title: "Gateway Demo",
        slug: `gateway-demo-${stamp}`,
        contentType: "demo",
        parentId: holder.id,
        demoPayload: { create: { slug, status: "draft" } },
      },
      select: { id: true },
    });
    const demo = await loadOwnedDemo(demoNode.id, ownerId);
    if (!demo) throw new Error("demo not loadable");
    rateKeys.push(demo.contentId);

    async function call(path: string, init: { method?: string; body?: string; host?: string; cookie?: string; ip?: string; headers?: Record<string, string> } = {}) {
      const headers: Record<string, string> = { host: init.host ?? liveHost, ...(init.headers ?? {}) };
      if (init.body !== undefined) headers["content-type"] = "application/json";
      if (init.cookie) headers.cookie = init.cookie;
      headers["x-forwarded-for"] = init.ip ?? "198.51.100.7";
      const res = await serveDemoRequest(new Request(`https://${init.host ?? liveHost}${path}`, { method: init.method ?? "GET", headers, body: init.body }));
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      return { status: res.status, json, text, headers: res.headers };
    }
    const post = (path: string, body: unknown, opts: { host?: string; cookie?: string; ip?: string } = {}) =>
      call(path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), ...opts });

    // ── The SDK and routing ──────────────────────────────────────────────
    const sdk = await call("/_dg/sdk.js");
    check(sdk.status === 200 && (sdk.headers.get("content-type") ?? "").includes("javascript") && sdk.text.includes("/_dg/api/") && sdk.text.includes("same-origin"), "GET /_dg/sdk.js serves the SDK as JavaScript", { status: sdk.status, ct: sdk.headers.get("content-type") });
    check((await call("/_dg/sdk.js", { method: "POST", body: "{}" })).status === 405, "POST /_dg/sdk.js → 405");
    const format = await call("/_dg/format.js");
    check(format.status === 200 && (format.headers.get("content-type") ?? "").includes("javascript") && format.text.includes("dgFormat") && sdk.text.includes('"/_dg/format.js"'), "GET /_dg/format.js serves the chat formatter the SDK loads", { status: format.status });
    check((await call("/_dg/sdk.js", { host: "example.com" })).status === 404, "a non-demo host never serves /_dg/ (404)");
    check((await call("/_dg/api/lead-form")).status === 405, "GET on an action → 405 (POST only)");

    // ── The database inside the demo ─────────────────────────────────────
    const created = await runDemoDataOp(
      demo,
      {
        op: "create",
        title: "Leads",
        columns: [
          { name: "Name", type: "text" },
          { name: "Email", type: "email" },
          { name: "Company", type: "text" },
          { name: "Featured", type: "checkbox" },
          { name: "Stage", type: "select", options: ["New", "Won"] },
        ],
      },
      ownerId,
    );
    check(created.ok && Boolean(created.databaseId), "create: a database inside the demo", created);
    const leadsId = created.databaseId ?? "";
    const leadsNode = await prisma.contentNode.findUnique({ where: { id: leadsId }, select: { parentId: true, contentType: true } });
    check(leadsNode?.parentId === demo.contentId && leadsNode.contentType === "data", "create: it is a garden database, a child of the demo", leadsNode);
    const refusedType = await runDemoDataOp(demo, { op: "create", title: "People", columns: [{ name: "Who", type: "person" }] }, ownerId);
    check(!refusedType.ok, "create: refuses a person column (plain columns only)", refusedType);
    const dupe = await runDemoDataOp(demo, { op: "create", title: "leads", columns: [{ name: "Name", type: "text" }] }, ownerId);
    check(!dupe.ok, "create: refuses a second database with the same title", dupe);

    const columns = await prisma.dataColumn.findMany({ where: { tableId: leadsId }, select: { id: true, key: true, name: true, config: true } });
    const featuredCol = columns.find((c) => c.name === "Featured");
    const stageOptionsBefore = JSON.stringify(columns.find((c) => c.name === "Stage")?.config);
    await prisma.dataView.create({
      data: {
        tableId: leadsId,
        ownerId,
        name: "Featured",
        position: "a1",
        filters: { op: "and", children: [{ columnId: featuredCol?.id, operator: "is", value: true }] },
      },
    });

    // ── The actions file, then a release ─────────────────────────────────
    const actionsFile = {
      actions: {
        "lead-form": { kind: "db.insert", database: "Leads", fields: ["Name", "Email", "Company", "Featured", "Stage"] },
        featured: { kind: "db.read", database: "Leads", view: "Featured", fields: ["Name", "Company", "Stage"] },
        "my-leads": { kind: "db.read", database: "Leads", rows: "visitor", fields: ["Name"] },
      },
    };
    const fileNode = await prisma.contentNode.create({
      data: {
        ownerId,
        title: DEMO_ACTIONS_FILE,
        slug: `gw-actions-${stamp}`,
        contentType: "code",
        parentId: demo.contentId,
        codePayload: { create: { code: JSON.stringify(actionsFile, null, 2), language: "json" } },
      },
      select: { id: true },
    });

    await prisma.contentNode.create({
      data: {
        ownerId,
        title: "index.html",
        slug: `gw-index-${stamp}`,
        contentType: "html",
        parentId: demo.contentId,
        htmlPayload: { create: { html: '<!doctype html><title>Demo</title><script src="https://js.hs-scripts.com/123.js"></script><script src="/_dg/sdk.js"></script>' } },
      },
    });

    // Live, no release yet: no actions.
    await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { status: "live" } });
    forgetDemoSlug(slug);
    const noRelease = await post("/_dg/api/lead-form", { Name: "A" });
    check(noRelease.status === 503 || noRelease.status === 404, "live without a release: actions are refused (nothing frozen yet)", noRelease);

    const state = await resolveDemoActions(demo, await planDemoSite(demo));
    check(state.errors.length === 0 && state.actions.length === 3, "the actions file resolves (3 actions, no errors)", state.errors);
    const read = state.actions.find((a) => a.alias === "featured");
    check(Boolean(read?.viewId) && read?.fields.every((f) => /^[A-Za-z0-9_-]{4,16}$/.test(f.columnKey)) === true, "resolved to a view id and immutable column keys", read);
    // The same commit publish makes (actionsForRelease → manifest), minus the file upload.
    const release = await prisma.demoRelease.create({
      data: { demoId: demo.contentId, manifest: { files: {}, actions: state.actions } as object, fileCount: 0, totalBytes: 0, publishedBy: "user" },
      select: { id: true },
    });
    await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { currentReleaseId: release.id, status: "live", publishedAt: new Date() } });
    demo.currentReleaseId = release.id;
    forgetDemoSlug(slug);

    // ── Inserts ──────────────────────────────────────────────────────────
    const first = await post("/_dg/api/lead-form", { Name: "Ada", Email: "ada@example.com", Company: "Acme %%internal: hot lead%%", Featured: true, Stage: "New" });
    const cookieMatch = /dg_v=([a-f0-9]{32})/.exec(first.headers.get("set-cookie") ?? "");
    check(first.status === 201 && Boolean(first.json.id) && Boolean(cookieMatch), "insert: 201 with the new row's id and a dg_v visitor cookie", { status: first.status, json: first.json });
    const visitorA = cookieMatch?.[1] ?? "";
    const cookieA = `dg_v=${visitorA}`;
    const row = await prisma.dataRow.findUnique({ where: { id: String(first.json.id) }, select: { draftedBy: true, draftedByRef: true, tableId: true } });
    check(row?.draftedBy === "demo" && row.draftedByRef === visitorA && row.tableId === leadsId, "insert: the row is stamped as this visitor's (draftedBy demo)", row);
    const second = await post("/_dg/api/lead-form", { Name: "Bob", Email: "bob@example.com", Company: "Beta", Featured: false }, { cookie: cookieA });
    check(second.status === 201 && !(second.headers.get("set-cookie") ?? "").includes("dg_v="), "insert: a returning visitor keeps their cookie (no new one)", second.status);

    const badEmail = await post("/_dg/api/lead-form", { Name: "C", Email: "not-an-email" }, { cookie: cookieA });
    check(badEmail.status === 400 && String(badEmail.json.error).includes("Email"), "insert: a bad email → 400 naming the field", badEmail.json);
    const newOption = await post("/_dg/api/lead-form", { Name: "D", Stage: "Lost" }, { cookie: cookieA });
    const stageOptionsAfter = JSON.stringify((await prisma.dataColumn.findFirst({ where: { tableId: leadsId, name: "Stage" }, select: { config: true } }))?.config);
    check(newOption.status === 400 && stageOptionsAfter === stageOptionsBefore, "insert: an unknown option → 400, and no option is created", newOption.json);
    const unknownField = await post("/_dg/api/lead-form", { Name: "E", Phone: "123" }, { cookie: cookieA });
    check(unknownField.status === 400 && String(unknownField.json.error).includes("Phone"), "insert: an undeclared field → 400 by name", unknownField.json);
    const objectValue = await post("/_dg/api/lead-form", { Name: { $gt: "" } }, { cookie: cookieA });
    check(objectValue.status === 400, "insert: an object as a value → 400", objectValue.json);
    check((await post("/_dg/api/lead-form", "{not json", { cookie: cookieA })).status === 400, "insert: a body that isn't JSON → 400");
    const huge = await post("/_dg/api/lead-form", { Name: "x".repeat(17_000) }, { cookie: cookieA });
    check(huge.status === 413, "insert: a body over 16 KB → 413", huge.status);
    const empty = await post("/_dg/api/lead-form", {}, { cookie: cookieA });
    check(empty.status === 400, "insert: nothing to save → 400", empty.json);

    // ── Reads ────────────────────────────────────────────────────────────
    const featured = await post("/_dg/api/featured", {});
    const rows = (featured.json.rows ?? []) as Array<Record<string, unknown>>;
    check(featured.status === 200 && rows.length === 1 && rows[0]?.Name === "Ada", "read: the view's filter applies (only the featured row)", featured.json);
    check(rows[0]?.Stage === "New", "read: a select comes back as its label, not an option id", rows[0]);
    check(rows[0]?.Company === "Acme", "read: %%private%% text is stripped before it leaves the garden", rows[0]);
    check(rows[0] && !("Email" in rows[0]), "read: only declared fields are returned", rows[0]);
    const mine = await post("/_dg/api/my-leads", {}, { cookie: cookieA });
    check(mine.status === 200 && (mine.json.rows as unknown[]).length === 2, "read rows:visitor — the visitor sees their own rows", mine.json);
    const stranger = await post("/_dg/api/my-leads", {}, { ip: "198.51.100.99" });
    check(stranger.status === 200 && (stranger.json.rows as unknown[]).length === 0, "read rows:visitor — a new visitor sees none (never all rows)", stranger.json);

    // ── Unknown, switched off ────────────────────────────────────────────
    check((await post("/_dg/api/nope", {})).status === 404, "an undeclared action → 404");
    check((await post("/_dg/api/..%2Fadmin", {})).status === 404, "a malformed action name → 404");
    await patchDemoSettings(demo, { actionsDisabled: ["lead-form"] });
    const off = await post("/_dg/api/lead-form", { Name: "F" }, { cookie: cookieA });
    check(off.status === 403, "an action switched off → 403", off.json);
    check((await post("/_dg/api/featured", {})).status === 200, "switching one action off leaves the others on");
    await patchDemoSettings(demo, { actionsDisabled: [] });
    check((await post("/_dg/api/lead-form", { Name: "G" }, { cookie: cookieA })).status === 201, "switched back on → 201 again");

    // ── Servability ──────────────────────────────────────────────────────
    await setDemoPaused(demo, true);
    check((await post("/_dg/api/featured", {})).status === 503, "paused demo → 503");
    await setDemoPaused(demo, false);
    await setDemoExpiry(demo, new Date(Date.now() - 60_000));
    check((await post("/_dg/api/featured", {})).status === 410, "expired demo → 410");
    await setDemoExpiry(demo, null);
    process.env.LIVE_DEMOS_DISABLED = "1";
    check((await post("/_dg/api/featured", {})).status === 503, "global kill switch → 503");
    delete process.env.LIVE_DEMOS_DISABLED;
    check((await post("/_dg/api/featured", {})).status === 200, "back to normal → 200");

    // ── The fence ────────────────────────────────────────────────────────
    await prisma.contentNode.update({ where: { id: leadsId }, data: { parentId: holder.id } });
    const fenced = await post("/_dg/api/featured", {});
    check(fenced.status === 403, "a database moved OUT of the demo stops answering (403)", fenced.json);
    const clearOutside = await runDemoDataOp(demo, { op: "clear", database: "Leads" }, ownerId);
    check(!clearOutside.ok, "clear: refused once the database is outside the demo", clearOutside);
    await prisma.contentNode.update({ where: { id: leadsId }, data: { parentId: demo.contentId } });
    check((await post("/_dg/api/featured", {})).status === 200, "moved back in → answers again");

    const outside = await applyLinkedSchema(ownerId, { tables: [{ title: "Real Customers", parentId: holder.id, columns: [{ name: "Name", type: "text", primary: true, description: null }] }] });
    const outsideId = outside.tables[0].id;
    for (const op of ["clear", "reset", "delete", "save-seed"] as const) {
      const r = await runDemoDataOp(demo, { op, database: outsideId }, ownerId);
      check(!r.ok, `${op}: refused for a database outside the demo (by id)`, r);
    }
    const byTitle = await runDemoDataOp(demo, { op: "clear", database: "Real Customers" }, ownerId);
    check(!byTitle.ok, "clear: refused for a database outside the demo (by title)", byTitle);
    const outsideNode = await prisma.contentNode.findUnique({ where: { id: outsideId }, select: { deletedAt: true } });
    check(outsideNode?.deletedAt === null, "the outside database is untouched", outsideNode);

    // ── Track ────────────────────────────────────────────────────────────
    const track = await post("/_dg/track", { name: "cta-click" }, { cookie: cookieA });
    check(track.status === 204, "track: 204", track.status);
    check((await post("/_dg/track", {}, { cookie: cookieA })).status === 400, "track: no name → 400");

    // ── Rate limits (start a fresh minute window so the burst lands in one) ──
    const intoMinute = Date.now() % 60_000;
    if (intoMinute > 40_000) await new Promise((r) => setTimeout(r, 60_000 - intoMinute + 200));
    const burstIp = "203.0.113.42";
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await post("/_dg/api/lead-form", { Name: `Burst ${i}` }, { ip: burstIp })).status);
    check(statuses.slice(0, 10).every((s) => s === 201) && statuses[10] === 429, "rate limit: 10 inserts a minute per visitor, the 11th → 429", statuses);
    check((await post("/_dg/api/lead-form", { Name: "Other visitor" }, { ip: "203.0.113.43" })).status === 201, "rate limit: another visitor is unaffected");

    // ── Events and the overview ──────────────────────────────────────────
    await settle();
    const events = await prisma.demoEvent.groupBy({ by: ["kind", "outcome"], where: { demoId: demo.contentId }, _count: true });
    const count = (kind: string, outcome: string) => events.find((e) => e.kind === kind && e.outcome === outcome)?._count ?? 0;
    check(count("action", "ok") >= 15 && count("action", "denied") >= 5 && count("action", "limited") >= 1 && count("track", "ok") === 1, "every call is logged as a DemoEvent (ok / denied / limited / track)", events);
    const overview = await demosOverview(ownerId);
    const entry = JSON.stringify(overview).includes(slug);
    check(entry, "the Demos overview lists this demo", undefined);
    const summary = await summarizeDemo(demo);
    const backend = summary.backend;
    check(backend.declared && backend.actions.length === 3 && backend.actions.every((a) => a.enabled && a.inRelease), "the Live Demo tab summary: 3 actions, all on, all in the release", backend.actions);
    check(backend.databases.some((d) => d.id === leadsId), "the Live Demo tab summary lists the demo's database", backend.databases);

    // ── Drafts: the file as it stands, the owner's token, draft CSP ──────
    const draftUrl = (await mintDraftPreview(demo, ownerId)).url;
    const draftHost = new URL(draftUrl).host;
    const draftRead = await post("/_dg/api/featured", {}, { host: draftHost });
    check(draftRead.status === 200, "draft: the owner's draft address runs actions", draftRead.status);
    await prisma.codePayload.update({ where: { contentId: fileNode.id }, data: { code: JSON.stringify({ actions: { ...actionsFile.actions, "new-one": { kind: "db.read", database: "Leads", fields: ["Name"] } } }) } });
    check((await post("/_dg/api/new-one", {}, { host: draftHost })).status === 200, "draft: an action added to the file works before publishing");
    check((await post("/_dg/api/new-one", {})).status === 404, "live: the same action is absent until published (release is frozen)");
    await prisma.codePayload.update({ where: { contentId: fileNode.id }, data: { code: '{"actions": {"broken": {"kind": "db.delete"}}}' } });
    const broken = await post("/_dg/api/featured", {}, { host: draftHost });
    check(broken.status === 409, "draft: a broken actions file → 409 naming the problem", broken.json);
    check((await post("/_dg/api/featured", {})).status === 200, "live: a broken file doesn't touch the published release");
    const draftPage = await call("/", { host: draftHost });
    const csp = draftPage.headers.get("content-security-policy") ?? "";
    check(draftPage.status === 200 && csp.includes("script-src 'self'") && !csp.includes("js.hs-scripts.com"), "draft CSP: the draft page loads, third-party scripts (HubSpot) blocked by default", { status: draftPage.status, csp: csp.slice(0, 160) });
    await patchDemoSettings(demo, { thirdPartyInDrafts: true });
    const draftPage2 = await call("/", { host: draftHost });
    check(draftPage2.status === 200 && !(draftPage2.headers.get("content-security-policy") ?? "").includes("script-src 'self'"), "draft CSP: the demo switch lets third-party scripts run in drafts", { status: draftPage2.status, csp: draftPage2.headers.get("content-security-policy") });
    const missing = await call("/nope.html", { host: draftHost });
    check((missing.headers.get("content-security-policy") ?? "").includes("script-src 'self'"), "draft CSP: the garden's own not-found page stays strict either way", missing.status);
    await settle();
    const draftEvents = await prisma.demoEvent.count({ where: { demoId: demo.contentId, draft: true } });
    check(draftEvents >= 2, "draft calls are logged as draft events", draftEvents);
    // Same shape as the real token, one character different.
    const label = draftHost.split(".")[0];
    const forged = label.slice(0, -1) + (label.endsWith("a") ? "b" : "a");
    check((await post("/_dg/api/featured", {}, { host: draftHost.replace(label, forged) })).status === 404, "draft: a token one character off → 404");

    // ── L4: .env, outbound refusals, inbound hooks ───────────────────────
    const HOOK_SECRET = `whsec_${"s".repeat(32)}`;
    const envNode = await prisma.contentNode.create({
      data: { ownerId, title: ".env", slug: `gw-env-${stamp}`, contentType: "env", parentId: demo.contentId, envPayload: { create: emptyEnvPayloadCreate() } },
      select: { id: true },
    });
    const liveRefused = await saveEnvEdits(ownerId, envNode.id, [{ name: "STRIPE_KEY", value: `sk_live_${"x".repeat(24)}` }]);
    check(!liveRefused.ok && /live/i.test(liveRefused.error ?? ""), ".env: a LIVE Stripe key is refused on save", liveRefused.error);
    const savedHook = await saveEnvEdits(ownerId, envNode.id, [{ name: "STRIPE_HOOK", value: HOOK_SECRET }, { name: "STRIPE_KEY", value: "placeholder-not-a-key" }]);
    check(savedHook.ok && savedHook.state?.entries.map((e) => e.name).join(",") === "STRIPE_HOOK,STRIPE_KEY", ".env: entries saved", savedHook.error);
    check(!JSON.stringify(savedHook.state).includes(HOOK_SECRET) && !JSON.stringify(savedHook.state).includes("s".repeat(12)), ".env: the editor state carries masked hints, never values", savedHook.state?.entries);
    const stored = await prisma.envPayload.findUnique({ where: { contentId: envNode.id } });
    check(Boolean(stored) && !stored!.ciphertext.includes("whsec_") && stored!.names.join(",") === "STRIPE_HOOK,STRIPE_KEY", ".env: values are encrypted at rest; only names are plain", stored?.names);
    const sources = await demoEnvSources(demo);
    check(sources.length === 1 && !sources[0].linked && sources[0].names.includes("STRIPE_HOOK"), ".env: the demo finds the .env inside it", sources);
    const revealed = await revealEnvValue(ownerId, envNode.id, "STRIPE_HOOK");
    const audit = await prisma.auditLog.findFirst({ where: { userId: ownerId, action: "env.reveal", targetContentId: envNode.id }, orderBy: { createdAt: "desc" } });
    check(revealed.value === HOOK_SECRET && (audit?.details as { name?: string })?.name === "STRIPE_HOOK" && !JSON.stringify(audit?.details).includes("whsec_"), ".env: reveal returns the value and logs the NAME only", audit?.details);

    const l4File = {
      actions: {
        ...actionsFile.actions,
        "charge": { kind: "vendor", profile: "stripe", secret: "STRIPE_KEY", method: "POST", path: "/v1/customers", input: { email: "email" }, body: { email: "{input.email}" }, response: ["id"] },
        "notify": { kind: "email", input: { email: "email" }, to: ["owner@example.com"], toInput: "email", allowDomains: ["acme.com"], subject: "Lead {email}" },
      },
      hooks: {
        "stripe-events": { verifier: "stripe", secret: "STRIPE_HOOK", database: "Leads", fields: { Name: "data.object.name", Email: "data.object.email" } },
      },
    };
    await prisma.codePayload.update({ where: { contentId: fileNode.id }, data: { code: JSON.stringify({ ...l4File, actions: { ...l4File.actions, ghost: { kind: "vendor", profile: "stripe", secret: "NOPE", path: "/v1/customers" } } }) } });
    const missingSecret = await resolveDemoActions(demo, await planDemoSite(demo));
    check(missingSecret.errors.some((e) => /ghost/.test(e) && /NOPE/.test(e)), "resolve: a vendor action naming a missing .env entry is an error by name", missingSecret.errors);
    await prisma.codePayload.update({ where: { contentId: fileNode.id }, data: { code: JSON.stringify(l4File) } });
    const l4State = await resolveDemoActions(demo, await planDemoSite(demo));
    check(l4State.errors.length === 0 && l4State.actions.length === 5 && l4State.hooks.length === 1 && l4State.hooks[0].databaseId === leadsId, "resolve: vendor + email actions and a hook into the demo's database", l4State.errors);
    const l4Release = await prisma.demoRelease.create({
      data: { demoId: demo.contentId, manifest: { files: {}, actions: l4State.actions, hooks: l4State.hooks } as object, fileCount: 0, totalBytes: 0, publishedBy: "user" },
      select: { id: true },
    });
    await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { currentReleaseId: l4Release.id } });
    demo.currentReleaseId = l4Release.id;
    forgetDemoSlug(slug);

    // Outbound refusals that never leave the machine.
    await prisma.platformSetting.upsert({ where: { key: "liveDemos.vendor.stripe" }, update: { value: false }, create: { key: "liveDemos.vendor.stripe", value: false } });
    const killed = await post("/_dg/api/charge", { email: "a@acme.com" }, { ip: "203.0.113.90" });
    check(killed.status === 503, "vendor: the Stripe kill switch → 503 before any key is read", killed.json);
    await prisma.platformSetting.upsert({ where: { key: "liveDemos.vendor.stripe" }, update: { value: true }, create: { key: "liveDemos.vendor.stripe", value: true } });
    const notAKey = await post("/_dg/api/charge", { email: "a@acme.com", extra: 1 }, { ip: "203.0.113.90" });
    check(notAKey.status === 400 && /extra/.test(String(notAKey.json.error)), "vendor: an undeclared input → 400 before the vendor is called", notAKey.json);
    const relay = await post("/_dg/api/notify", { email: "pat@evil.example" }, { ip: "203.0.113.91" });
    check(relay.status === 400 && /acme\.com/.test(String(relay.json.error)), "email: a visitor address outside allowDomains → 400 (no open relay)", relay.json);
    await prisma.platformSetting.upsert({ where: { key: "liveDemos.emailActions" }, update: { value: false }, create: { key: "liveDemos.emailActions", value: false } });
    check((await post("/_dg/api/notify", { email: "pat@acme.com" }, { ip: "203.0.113.91" })).status === 503, "email: the email kill switch → 503");

    // Inbound: a signed Stripe event becomes a row; a replay writes nothing; a forgery is refused.
    const event = JSON.stringify({ id: `evt_smoke_${stamp}`, type: "customer.created", data: { object: { name: "Hooked Hannah", email: "hannah@acme.com" } } });
    const hookPost = (body: string, headers: Record<string, string>) => call("/_dg/hooks/stripe-events", { method: "POST", body, headers });
    const rowsBefore = await prisma.dataRow.count({ where: { tableId: leadsId, deletedAt: null } });
    const hooked = await hookPost(event, signForTest("stripe", HOOK_SECRET, event));
    const hookedRow = await prisma.dataRow.findFirst({ where: { tableId: leadsId, draftedByRef: "hook:stripe-events" }, orderBy: { createdAt: "desc" } });
    check(hooked.status === 200 && hookedRow?.draftedBy === "demo", "hook: a Stripe-signed event writes a row, stamped as the demo's", { status: hooked.status, json: hooked.json });
    check(JSON.stringify(hookedRow?.data ?? {}).includes("Hooked Hannah"), "hook: the mapped event fields land in their columns", hookedRow?.data);
    const replay = await hookPost(event, signForTest("stripe", HOOK_SECRET, event));
    check(replay.status === 200 && replay.json.duplicate === true && (await prisma.dataRow.count({ where: { tableId: leadsId, deletedAt: null } })) === rowsBefore + 1, "hook: the same event id again → 200, nothing written (dedupe)", replay.json);
    const forgedHook = await hookPost(event.replace("Hannah", "Mallory"), signForTest("stripe", HOOK_SECRET, event));
    check(forgedHook.status === 401, "hook: a body that doesn't match its signature → 401", forgedHook.status);
    const wrongKey = await hookPost(event, signForTest("stripe", "whsec_wrong", event));
    check(wrongKey.status === 401, "hook: signed with another secret → 401", wrongKey.status);
    const stale = await hookPost(event, signForTest("stripe", HOOK_SECRET, event, { t: Math.floor(Date.now() / 1000) - 900 }));
    check(stale.status === 401, "hook: a signature 15 minutes old → 401 (replay window)", stale.status);
    check((await call("/_dg/hooks/nope", { method: "POST", body: "{}" })).status === 404, "hook: an undeclared hook → 404");
    check((await call("/_dg/hooks/stripe-events")).status === 405, "hook: GET → 405");
    await settle();
    const hookEvents = await prisma.demoEvent.findMany({ where: { demoId: demo.contentId, kind: "hook" }, select: { outcome: true, reason: true, dedupeKey: true } });
    check(hookEvents.filter((e) => e.outcome === "ok" && e.dedupeKey).length === 1 && hookEvents.filter((e) => e.outcome === "denied" && /signature/.test(e.reason ?? "")).length >= 3, "hook: one claimed event, the refusals logged as denied (signature)", hookEvents);

    const l4Summary = (await summarizeDemo(demo)).backend;
    check(l4Summary.env.length === 1 && l4Summary.env[0].names.join(",") === "STRIPE_HOOK,STRIPE_KEY" && l4Summary.hooks[0]?.path === "/_dg/hooks/stripe-events", "the Live Demo tab lists the .env (names) and the hook's address", { env: l4Summary.env, hooks: l4Summary.hooks });
    check(!JSON.stringify(l4Summary).includes(HOOK_SECRET), "the Live Demo tab summary carries no value", undefined);
    check((await openEnvSecrets(envNode.id, "00000000-0000-0000-0000-000000000000")) === null, ".env: another user can't open it", undefined);
    // ── L5: the assistant (a mock model — nothing is billed) ─────────────
    const charterNode = await prisma.contentNode.create({
      data: {
        ownerId,
        title: "Charter",
        slug: `gw-charter-${stamp}`,
        contentType: "note",
        parentId: demo.contentId,
        notePayload: {
          create: {
            tiptapJson: {
              type: "doc",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "You sell Acme widgets. A widget costs 42 dollars." }] },
                { type: "paragraph", content: [{ type: "text", text: "Internal margin is 90 percent.", marks: [{ type: "privateText" }] }] },
              ],
            } as object,
          },
        },
      },
      select: { id: true },
    });
    const fileRow = await prisma.codePayload.findUnique({ where: { contentId: fileNode.id }, select: { code: true } });
    const baseFile = JSON.parse(fileRow?.code ?? "{}") as { actions: Record<string, unknown> };
    const writeActions = (assistant: Record<string, unknown>) =>
      prisma.codePayload.update({ where: { contentId: fileNode.id }, data: { code: JSON.stringify({ ...baseFile, actions: { ...baseFile.actions, assistant } }, null, 2) } });

    await writeActions({ kind: "ai", charter: "Charter", tools: ["lead-form"] });
    const writeTool = await resolveDemoActions(demo, await planDemoSite(demo));
    check(writeTool.errors.some((e) => /assistant/.test(e) && /lead-form/.test(e)), "ai: a tool that writes (db.insert) is refused when the file resolves", writeTool.errors);
    await writeActions({ kind: "ai", charter: "Nowhere", tools: [] });
    const noCharter = await resolveDemoActions(demo, await planDemoSite(demo));
    check(noCharter.errors.some((e) => /Nowhere/.test(e)), "ai: a charter that isn't a note inside the demo is refused", noCharter.errors);

    await writeActions({ kind: "ai", charter: "Charter", tools: ["featured"], dailyBudgetUsd: 0.05 });
    const aiState = await resolveDemoActions(demo, await planDemoSite(demo));
    const aiAction = aiState.actions.find((a) => a.alias === "assistant");
    check(aiState.errors.length === 0 && aiAction?.ai?.charterId === charterNode.id && aiAction.ai.tools.join() === "featured", "ai: resolves to the charter note's id and its read-only tool", { errors: aiState.errors, ai: aiAction?.ai });
    const aiRelease = await prisma.demoRelease.create({
      data: { demoId: demo.contentId, manifest: { files: {}, actions: aiState.actions } as object, fileCount: 0, totalBytes: 0, publishedBy: "user" },
      select: { id: true },
    });
    await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { currentReleaseId: aiRelease.id } });
    forgetDemoSlug(slug);

    // Through the gateway with the admin switch OFF (the default): a resting reply, never a model.
    await prisma.platformSetting.upsert({ where: { key: "liveDemos.assistant" }, update: { value: false }, create: { key: "liveDemos.assistant", value: false } });
    const restingCall = await post("/_dg/api/assistant", { message: "Hello?" }, { ip: "203.0.113.90" });
    check(restingCall.status === 200 && restingCall.json.resting === true, "ai: switched off → 200 with a resting reply (through the gateway)", restingCall);

    // From here the model is a mock handed straight to serveAssistant: the gateway would use the owner's paid route.
    await prisma.platformSetting.upsert({ where: { key: "liveDemos.assistant" }, update: { value: true }, create: { key: "liveDemos.assistant", value: true } });
    await prisma.platformSetting.upsert({ where: { key: "liveDemos.assistantDailyUsd" }, update: { value: 2 }, create: { key: "liveDemos.assistantDailyUsd", value: 2 } });
    const usage = { inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 } };
    const prompts: string[] = [];
    const textChunks = (text: string, id: string) => [
      { type: "text-start" as const, id },
      { type: "text-delta" as const, id, delta: text },
      { type: "text-end" as const, id },
    ];
    let toolStep = 0;
    const mock = (mode: "text" | "tool") =>
      new MockLanguageModelV3({
        doStream: async (options) => {
          prompts.push(JSON.stringify(options.prompt));
          const toolTurn = mode === "tool" && toolStep++ === 0;
          const chunks: MockStreamPart[] = toolTurn
            ? [
                { type: "stream-start" as const, warnings: [] },
                { type: "tool-call" as const, toolCallId: "call-1", toolName: "featured", input: "{}" },
                { type: "finish" as const, finishReason: { unified: "tool-calls" as const, raw: "tool_use" }, usage },
              ]
            : [{ type: "stream-start" as const, warnings: [] }, ...textChunks(mode === "tool" ? "Ada is featured." : "A widget costs 42 dollars.", "t1"), { type: "finish" as const, finishReason: { unified: "stop" as const, raw: "stop" }, usage }];
          return { stream: simulateReadableStream({ chunks }) };
        },
      });
    const assistantDemo = { contentId: demo.contentId, ownerId, slug, draft: false, actions: aiState.actions };
    const viaGateway = async (alias: string, body: unknown) => {
      const r = await post(`/_dg/api/${alias}`, body, { ip: "203.0.113.91" });
      return { status: r.status, body: r.json, outcome: r.status === 200 ? "ok" : "error" } as RunResult;
    };
    const ask = async (message: string, opts: { conversation?: string; visitor?: string; mode?: "text" | "tool" } = {}) => {
      const res = await serveAssistant(assistantDemo, aiAction!, { message, ...(opts.conversation ? { conversation: opts.conversation } : {}) }, { id: opts.visitor ?? "smoke-visitor-ai", ipHash: null }, { runAction: viaGateway, model: mock(opts.mode ?? "text"), modelId: "mock-model" });
      const text = await res.text();
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(text);
      } catch {
        /* a streamed reply */
      }
      return { status: res.status, text, body, conversation: res.headers.get("x-dg-conversation") };
    };

    const answer = await ask("How much is a widget?");
    check(answer.status === 200 && answer.text.includes("42 dollars") && Boolean(answer.conversation), "ai: streams the reply and names the conversation", answer);
    check(prompts[0]?.includes("Acme widgets") === true, "ai: the charter note is the system prompt", prompts[0]?.slice(0, 300));
    check(prompts[0]?.includes("margin") === false, "ai: the charter's private (commented-out) text never reaches the model", undefined);
    const convo = await prisma.conversation.findUnique({ where: { id: answer.conversation ?? "" }, select: { ownerId: true, demoId: true, visitorId: true, expiresAt: true, _count: { select: { messages: true } } } });
    const days = convo?.expiresAt ? (convo.expiresAt.getTime() - Date.now()) / 86_400_000 : 0;
    check(convo?.ownerId === ownerId && convo.demoId === demo.contentId && convo.visitorId === "smoke-visitor-ai" && convo._count.messages === 2 && days > 29 && days < 31, "ai: the transcript is the owner's, filed under the demo, two messages, expires in 30 days", convo);
    const aiEvent = await prisma.demoEvent.findFirst({ where: { demoId: demo.contentId, kind: "ai", outcome: "ok" }, orderBy: { at: "desc" }, select: { costUsd: true, latencyMs: true, reason: true } });
    check(typeof aiEvent?.costUsd === "number" && aiEvent.costUsd > 0 && aiEvent.reason === null && aiEvent.latencyMs !== null, "ai: the reservation became the reply's cost event", aiEvent);

    const followUp = await ask("And two?", { conversation: answer.conversation ?? undefined });
    check(followUp.conversation === answer.conversation && prompts[1]?.includes("How much is a widget?") === true, "ai: the same conversation continues with its history", { first: answer.conversation, again: followUp.conversation });
    const otherVisitor = await ask("Hi", { conversation: answer.conversation ?? undefined, visitor: "smoke-visitor-other" });
    check(Boolean(otherVisitor.conversation) && otherVisitor.conversation !== answer.conversation, "ai: another visitor naming that conversation gets a new one (never reads it)", otherVisitor.conversation);
    check((await ask("x".repeat(2_001))).status === 400, "ai: a message over 2,000 characters → 400");

    const toolAnswer = await ask("Who is featured?", { mode: "tool" });
    const toolPrompt = prompts[prompts.length - 1] ?? "";
    check(toolAnswer.text.includes("Ada is featured") && toolPrompt.includes("Ada"), "ai: a read-only tool runs through the gateway and its rows reach the model", { text: toolAnswer.text, prompt: toolPrompt.slice(-300) });
    const toolMsg = await prisma.conversationMessage.findFirst({ where: { conversationId: toolAnswer.conversation ?? "", role: "assistant" }, select: { metadata: true } });
    check(JSON.stringify(toolMsg?.metadata ?? {}).includes('"alias":"featured"'), "ai: the reply records which tool it called", toolMsg?.metadata);

    // The owner predicate: never in the owner's own chat list or chat reads.
    const ownerList = await listConversations(ownerId, { limit: 500 });
    check(!ownerList.some((c) => c.id === answer.conversation), "ai: the transcript is NOT in the owner's chat list", undefined);
    const ownerRead = await getConversation(ownerId, answer.conversation ?? "").then(() => "read", () => "refused");
    check(ownerRead === "refused", "ai: the owner's chat reader refuses a demo transcript", ownerRead);
    const transcripts = await listDemoTranscripts(assistantDemo);
    check(transcripts.some((t) => t.id === answer.conversation), "ai: it IS in the Live Demo tab's transcript list", transcripts.map((t) => t.id));
    const thread = await readDemoTranscript(assistantDemo, answer.conversation ?? "");
    check(thread?.length === 4, "ai: the tab reads the whole thread (two turns)", thread?.length);

    // Budgets.
    const filler = await prisma.demoEvent.create({ data: { demoId: demo.contentId, kind: "ai", outcome: "ok", reason: "smoke filler", costUsd: 0.05 }, select: { id: true } });
    const capped = await ask("Still there?");
    check(capped.body.resting === true, "ai: this demo's daily budget spent → a resting reply", capped.body);
    const cappedEvent = await prisma.demoEvent.findFirst({ where: { demoId: demo.contentId, kind: "ai" }, orderBy: { at: "desc" }, select: { outcome: true, reason: true } });
    check(cappedEvent?.outcome === "limited" && /demo daily budget/.test(cappedEvent.reason ?? ""), "ai: the refusal is logged as limited (demo budget)", cappedEvent);
    await prisma.demoEvent.delete({ where: { id: filler.id } });
    await prisma.platformSetting.update({ where: { key: "liveDemos.assistantDailyUsd" }, data: { value: 0 } });
    const globalCapped = await ask("Now?");
    const globalEvent = await prisma.demoEvent.findFirst({ where: { demoId: demo.contentId, kind: "ai" }, orderBy: { at: "desc" }, select: { reason: true } });
    check(globalCapped.body.resting === true && /global daily budget/.test(globalEvent?.reason ?? ""), "ai: the global daily budget caps every demo", { body: globalCapped.body, globalEvent });
    await prisma.platformSetting.update({ where: { key: "liveDemos.assistantDailyUsd" }, data: { value: 2 } });

    // The charter fence: moved out of the demo, the assistant stops.
    await prisma.contentNode.update({ where: { id: charterNode.id }, data: { parentId: holder.id } });
    check((await ask("Hello?")).status === 409, "ai: a charter moved OUT of the demo → 409");
    await prisma.contentNode.update({ where: { id: charterNode.id }, data: { parentId: demo.contentId } });

    // The owner deletes one transcript; the sweep removes expired ones and old LOG events only.
    check((await deleteDemoTranscript(assistantDemo, otherVisitor.conversation ?? "")) && !(await prisma.conversation.findUnique({ where: { id: otherVisitor.conversation ?? "" } })), "ai: the owner can delete a transcript", undefined);
    await prisma.conversation.update({ where: { id: answer.conversation ?? "" }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const longAgo = new Date(Date.now() - 100 * 86_400_000);
    const oldLog = await prisma.demoEvent.create({ data: { demoId: demo.contentId, kind: "ai", outcome: "ok", at: longAgo }, select: { id: true } });
    const oldRecord = await prisma.demoEvent.create({ data: { demoId: demo.contentId, kind: "record", outcome: "ok", at: longAgo }, select: { id: true } });
    const swept = await sweepDemoData();
    const [convoAfter, toolConvoAfter, oldLogAfter, oldRecordAfter] = await Promise.all([
      prisma.conversation.findUnique({ where: { id: answer.conversation ?? "" } }),
      prisma.conversation.findUnique({ where: { id: toolAnswer.conversation ?? "" } }),
      prisma.demoEvent.findUnique({ where: { id: oldLog.id } }),
      prisma.demoEvent.findUnique({ where: { id: oldRecord.id } }),
    ]);
    check(swept.transcriptsDeleted >= 1 && !convoAfter && Boolean(toolConvoAfter), "sweep: an expired transcript is deleted, a live one kept", { swept, kept: Boolean(toolConvoAfter) });
    check(!oldLogAfter && Boolean(oldRecordAfter), "sweep: 100-day-old log events go; record events stay", { oldLog: Boolean(oldLogAfter), oldRecord: Boolean(oldRecordAfter) });

    await sealEnvSecrets(envNode.id, {});

    // ── Seeds and the rest of the data ops ───────────────────────────────
    const saved = await runDemoDataOp(demo, { op: "save-seed", database: "Leads" }, ownerId).catch((e: Error) => ({ ok: false, message: `threw: ${e.message}` }));
    if (!saved.ok && /storage|provider|credential|threw/i.test(saved.message)) {
      skip("save-seed / reset", `no storage for the local owner: ${saved.message.slice(0, 120)}`);
    } else {
      check(saved.ok, "save-seed: the rows are saved as the seed", saved);
      const seededCount = await prisma.dataRow.count({ where: { tableId: leadsId, deletedAt: null } });
      await post("/_dg/api/lead-form", { Name: "After seed" }, { ip: "203.0.113.77" });
      const reset = await runDemoDataOp(demo, { op: "reset", database: "Leads" }, ownerId);
      const afterReset = await prisma.dataRow.count({ where: { tableId: leadsId, deletedAt: null } });
      check(reset.ok && afterReset === seededCount, "reset: back to exactly the seed's rows", { reset, seededCount, afterReset });
    }
    const cleared = await runDemoDataOp(demo, { op: "clear", database: "Leads" }, ownerId);
    check(cleared.ok && (await prisma.dataRow.count({ where: { tableId: leadsId, deletedAt: null } })) === 0, "clear: every row of the demo's database removed", cleared);
    const deleted = await runDemoDataOp(demo, { op: "delete", database: "Leads" }, ownerId);
    const leadsAfter = await prisma.contentNode.findUnique({ where: { id: leadsId }, select: { deletedAt: true } });
    check(deleted.ok && leadsAfter?.deletedAt !== null, "delete: the demo's database goes to the trash", deleted);
    const gone = await post("/_dg/api/featured", {});
    check(gone.status === 403 || gone.status === 409, "a trashed database stops answering", gone);
  } catch (error) {
    failures += 1;
    console.log("FAIL the run threw:", error);
  } finally {
    // Everything this run made, hard-deleted.
    const ids = new Set<string>([holder.id]);
    for (let frontier = [holder.id]; frontier.length; ) {
      const kids = await prisma.contentNode.findMany({ where: { parentId: { in: frontier } }, select: { id: true } });
      frontier = kids.map((k) => k.id).filter((id) => !ids.has(id));
      frontier.forEach((id) => ids.add(id));
    }
    // Audit rows point at the content: remove this run's first.
    await prisma.auditLog.deleteMany({ where: { action: "env.reveal", targetContentId: { in: [...ids] } } }).catch(() => undefined);
    await prisma.contentNode.deleteMany({ where: { id: { in: [...ids] } } });
    for (const demoId of rateKeys) await prisma.rateLimitCounter.deleteMany({ where: { key: { contains: demoId } } });
    // The kill switches exactly as found (absent rows stay absent).
    await prisma.platformSetting.deleteMany({ where: { key: { in: switchKeys } } });
    for (const row of switchRows) await prisma.platformSetting.create({ data: { key: row.key, value: row.value as object, updatedById: row.updatedById } });
    console.log(`\nsmoke-demo-gateway: ${passes} passed, ${failures} failed, ${skips} skipped (cleaned up ${ids.size} nodes)`);
    await prisma.$disconnect();
    process.exit(failures ? 1 : 0);
  }
}

// Inside a trace, as instrumentation.ts runs every request (trashContent opens spans).
Promise.resolve(withTrace("demo-gateway-smoke", main)).catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
