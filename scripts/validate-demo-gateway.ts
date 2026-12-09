/**
 * `pnpm demos:gateway:check` — the Live Demo gateway's refusals (LIVE-DEMOS-PLAN §6, L3).
 *
 * The gateway runs AI-written pages' calls against the owner's databases with
 * no login, so every refusal is pinned here, behaviour first:
 *
 *   1. The actions file: what parses, what is refused, by name.
 *   2. What crosses the boundary: readable/writable column types (nothing that
 *      points outside the demo), values out (private text stripped, labels not
 *      ids), values in (strict: no new options, size caps, no objects).
 *   3. The gateway's order of checks (source): servable → declared → switched
 *      on → body size → limits (429 + logged) → the database still INSIDE the
 *      demo → run. The demo comes from the HOST (never the path or body), and
 *      the gateway never reads a DG session.
 *   4. Drafts: third-party scripts blocked unless the demo opts in; reserved
 *      `/_dg/` paths routed before the GET-only check.
 *   5. Demo data ops: only databases inside the demo; actions frozen into
 *      releases; visitor rows never count as AI-drafted.
 *
 * Server modules are `server-only`/Prisma, so they are pinned by source
 * assertions; the pure modules are executed. Mutation-tested (see the PR).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEMO_ACTIONS_FILE,
  GATEWAY_LIMITS,
  GATEWAY_READABLE_TYPES,
  GATEWAY_WRITABLE_TYPES,
  gatewayCellIn,
  gatewayCellOut,
  gatewayColumnProblem,
  gatewayInsertCells,
  isDemoActionAlias,
  isReservedDemoPath,
  parseDemoActionsFile,
  type GatewayColumn,
} from "../extensions/live-demos/lib/actions";
import { DEMO_SDK_JS } from "../extensions/live-demos/lib/sdk";
import { planDemoPaths } from "../extensions/live-demos/lib/paths";
import { readDemoSettings } from "../extensions/live-demos/lib/demo-settings";
import { DEMO_BACKEND_GUIDANCE, DEMO_SERVER_INSTRUCTIONS, claudeCodeSkillMarkdown, demoWorkflowGuidance } from "../extensions/live-demos/lib/ai-guidance";
import { isAiDraftedRow } from "../lib/domain/data/authorship";
import { stripPrivateText } from "../lib/domain/content/private-content";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const read = (path: string) => readFileSync(path, "utf8");
const has = (errors: string[], needle: string) => errors.some((e) => e.includes(needle));

// ── 1. The actions file ────────────────────────────────────────────────────
console.log("1. garden.actions.json");
check("the documented example parses: list fields, map fields, view, limit, visitor scope", () => {
  const parsed = parseDemoActionsFile(
    JSON.stringify({
      actions: {
        "lead-form": { kind: "db.insert", database: "Leads", fields: ["Name", "Email"] },
        quotes: { kind: "db.read", database: "data/Quotes", view: "Approved", fields: { quote: "Quote", by: "Author" }, limit: 20, rows: "visitor" },
      },
    }),
  );
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.actions.length, 2);
  const [insert, readAction] = parsed.actions;
  assert.deepEqual(insert.fields, [
    { field: "Name", column: "Name" },
    { field: "Email", column: "Email" },
  ]);
  assert.equal(insert.limit, GATEWAY_LIMITS.readDefault);
  assert.deepEqual(readAction.fields, [
    { field: "quote", column: "Quote" },
    { field: "by", column: "Author" },
  ]);
  assert.equal(readAction.view, "Approved");
  assert.equal(readAction.limit, 20);
  assert.equal(readAction.rows, "visitor");
});
check("every malformed declaration is refused BY NAME", () => {
  assert.ok(has(parseDemoActionsFile("{nope").errors, "isn't valid JSON"));
  assert.ok(has(parseDemoActionsFile("[]").errors, 'needs an "actions" object'));
  const errs = (spec: unknown) => parseDemoActionsFile(JSON.stringify({ actions: { a: spec } })).errors;
  assert.ok(has(parseDemoActionsFile(JSON.stringify({ actions: { "Lead Form": { kind: "db.read" } } })).errors, "lowercase letters"));
  assert.ok(has(errs({ kind: "db.delete", database: "X", fields: ["A"] }), '"kind" must be one of'));
  assert.ok(has(errs({ kind: "db.read", fields: ["A"] }), '"database" names a database'));
  assert.ok(has(errs({ kind: "db.read", database: "X" }), '"fields" lists'));
  assert.ok(has(errs({ kind: "db.read", database: "X", fields: [] }), "can't be empty"));
  assert.ok(has(errs({ kind: "db.read", database: "X", fields: { a: "A", b: 3 } }), "maps a JSON key"));
  assert.ok(has(errs({ kind: "db.read", database: "X", fields: { a: "A" }, limit: 1000 }), '"limit" is 1–'));
  assert.ok(has(errs({ kind: "db.read", database: "X", fields: ["A"], rows: "everyone" }), '"rows" is "all" or "visitor"'));
  assert.ok(has(errs({ kind: "db.insert", database: "X", fields: ["A"], view: "V" }), '"view" applies to db.read only'));
  assert.ok(has(errs({ kind: "db.insert", database: "X", fields: ["A"], secret: "x" }), 'unknown setting "secret"'));
  const many = Object.fromEntries(Array.from({ length: GATEWAY_LIMITS.maxActions + 1 }, (_, i) => [`a${i}`, { kind: "db.read", database: "X", fields: ["A"] }]));
  assert.ok(has(parseDemoActionsFile(JSON.stringify({ actions: many })).errors, `At most ${GATEWAY_LIMITS.maxActions} actions`));
});
check("aliases are URL-safe; reserved /_dg paths are the garden's", () => {
  assert.ok(isDemoActionAlias("lead-form") && !isDemoActionAlias("../x") && !isDemoActionAlias("A"));
  assert.ok(isReservedDemoPath("/_dg/api/x") && isReservedDemoPath("/_dg/sdk.js") && isReservedDemoPath("/_dg"));
  assert.ok(!isReservedDemoPath("/_dgx/a") && !isReservedDemoPath("/index.html"));
});
check("the actions file is never published (site root only; a nested copy is just a file)", () => {
  const plan = planDemoPaths("root", [
    { id: "root", parentId: null, title: "Demo", contentType: "demo", codeLanguage: null, fileName: null },
    { id: "i", parentId: "root", title: "index.html", contentType: "html", codeLanguage: null, fileName: null },
    { id: "a", parentId: "root", title: DEMO_ACTIONS_FILE, contentType: "code", codeLanguage: "json", fileName: null },
    { id: "f", parentId: "root", title: "docs", contentType: "folder", codeLanguage: null, fileName: null },
    { id: "n", parentId: "f", title: DEMO_ACTIONS_FILE, contentType: "code", codeLanguage: "json", fileName: null },
  ]);
  assert.deepEqual(plan.entries.map((e) => e.path), ["docs/garden.actions.json", "index.html"]);
  assert.ok(plan.skipped.some((s) => s.nodeId === "a"));
});

// ── 2. What crosses the boundary ───────────────────────────────────────────
console.log("2. values");
const col = (type: string, extra: Partial<GatewayColumn> = {}): GatewayColumn => ({ key: `k_${type}`, name: type, type, ...extra });
const options = { options: [{ id: "o1", label: "Hot" }, { id: "o2", label: "Cold" }] };
check("nothing that points outside the demo is readable; computed and system columns aren't writable", () => {
  for (const type of ["relation", "person", "contentLink", "file", "formula", "rollup", "lookup", "createdBy", "updatedBy", "autoNumber"]) {
    assert.ok(!GATEWAY_READABLE_TYPES.has(type), `${type} must not be readable`);
    assert.ok(gatewayColumnProblem("db.read", col(type)), `${type} read refused`);
    assert.ok(gatewayColumnProblem("db.insert", col(type)), `${type} write refused`);
  }
  for (const type of ["createdAt", "updatedAt"]) {
    assert.equal(gatewayColumnProblem("db.read", col(type)), null);
    assert.ok(!GATEWAY_WRITABLE_TYPES.has(type) && gatewayColumnProblem("db.insert", col(type)));
  }
  assert.equal(gatewayColumnProblem("db.insert", col("email")), null);
});
check("values out: labels not ids, typed scalars, PRIVATE TEXT NEVER LEAVES", () => {
  const row = { createdAt: "2026-12-08T10:00:00.000Z", updatedAt: new Date("2026-12-08T11:00:00Z") };
  assert.equal(gatewayCellOut(col("select", { config: options }), "o1", row), "Hot");
  assert.deepEqual(gatewayCellOut(col("multiSelect", { config: options }), ["o2", "gone", "o1"], row), ["Cold", "Hot"]);
  assert.equal(gatewayCellOut(col("checkbox"), true, row), true);
  assert.equal(gatewayCellOut(col("checkbox"), "yes", row), false);
  assert.equal(gatewayCellOut(col("number"), 4.5, row), 4.5);
  assert.equal(gatewayCellOut(col("number"), "4", row), null);
  assert.equal(gatewayCellOut(col("createdAt"), undefined, row), "2026-12-08T10:00:00.000Z");
  assert.equal(gatewayCellOut(col("text"), "Great product %%internal: churn risk%% overall", row), "Great product  overall");
  assert.equal(gatewayCellOut(col("longText"), "Visible. %%unclosed secret to the end", row), "Visible.");
  assert.equal(gatewayCellOut(col("text"), undefined, row), null);
  assert.equal(stripPrivateText("no markers"), "no markers");
});
check("values in: strict — no new options, no objects, size caps, real emails and links", () => {
  assert.deepEqual(gatewayCellIn(col("select", { config: options }), "hot"), { value: "o1" });
  assert.ok(gatewayCellIn(col("select", { config: options }), "Lukewarm").error, "a visitor never creates an option");
  assert.deepEqual(gatewayCellIn(col("multiSelect", { config: options }), ["Hot", "hot", "Cold"]), { value: ["o1", "o2"] });
  assert.ok(gatewayCellIn(col("multiSelect", { config: options }), ["Hot", "Nope"]).error);
  assert.deepEqual(gatewayCellIn(col("number"), "42"), { value: 42 });
  assert.ok(gatewayCellIn(col("number"), "4 2").error);
  assert.ok(gatewayCellIn(col("checkbox"), "true").error);
  assert.deepEqual(gatewayCellIn(col("date"), "2026-12-31"), { value: "2026-12-31" });
  assert.ok(gatewayCellIn(col("date"), "tomorrow").error);
  assert.ok(gatewayCellIn(col("text"), { $gt: "" }).error, "objects are refused");
  assert.ok(gatewayCellIn(col("text"), "x".repeat(GATEWAY_LIMITS.maxTextChars + 1)).error);
  assert.equal(gatewayCellIn(col("longText"), "x".repeat(GATEWAY_LIMITS.maxTextChars + 1)).error, undefined);
  assert.ok(gatewayCellIn(col("email"), "not-an-email").error);
  assert.ok(gatewayCellIn(col("url"), "javascript:alert(1)").error);
  assert.deepEqual(gatewayCellIn(col("text"), "  Ada  "), { value: "Ada" });
  assert.deepEqual(gatewayCellIn(col("text"), ""), { value: null });
});
check("an insert body: unknown fields refused by name, removed columns refused, all-empty refused", () => {
  const action = { fields: [{ field: "name", columnKey: "kn", columnName: "Name", type: "text" }, { field: "email", columnKey: "ke", columnName: "Email", type: "email" }] };
  const columns = new Map<string, GatewayColumn>([
    ["kn", { key: "kn", name: "Name", type: "text" }],
    ["ke", { key: "ke", name: "Email", type: "email" }],
  ]);
  assert.deepEqual(gatewayInsertCells(action, columns, { name: "Ada", email: "ada@example.com" }), { cells: { kn: "Ada", ke: "ada@example.com" }, errors: [] });
  assert.ok(has(gatewayInsertCells(action, columns, { name: "Ada", role: "admin" }).errors, '"role" isn\'t a field'));
  assert.ok(has(gatewayInsertCells(action, new Map([["kn", columns.get("kn")!]]), { email: "a@b.co" }).errors, "was removed"));
  assert.ok(has(gatewayInsertCells(action, columns, { name: "" }).errors, "Nothing to save"));
  assert.ok(gatewayInsertCells(action, columns, ["Ada"]).errors.length > 0);
});

// ── 3. The gateway's order of checks ───────────────────────────────────────
console.log("3. the gateway");
const gateway = read("extensions/live-demos/server/gateway.ts");
const serve = gateway.slice(gateway.indexOf("export async function serveGatewayRequest"));
const at = (needle: string) => {
  const i = serve.indexOf(needle);
  assert.ok(i >= 0, `serveGatewayRequest must contain: ${needle}`);
  return i;
};
check("the demo comes from the HOST, and the gateway never reads a DG session", () => {
  assert.ok(serve.includes("await resolveGatewayDemo(match)"), "the demo is the host's");
  assert.ok(!/match\.slug\s*=|body\.(slug|demoId)|searchParams/.test(serve), "never from the path, body or query");
  for (const banned of ["requireAuth", "getSession", "next/headers", "dg_session", "auth/middleware"]) {
    assert.ok(!gateway.includes(banned), `gateway must not touch ${banned}`);
  }
});
check("a live demo must be servable (expired / paused / killed refused); drafts refuse when killed", () => {
  const resolve = gateway.slice(gateway.indexOf("async function resolveGatewayDemo"), gateway.indexOf("async function overLimit"));
  assert.ok(/demoServability\(demo, new Date\(\), areDemosDisabled\(\)\)/.test(resolve));
  assert.ok(/if \(!state\.servable\)/.test(resolve));
  assert.ok(/match\.kind === "draft"[\s\S]*if \(areDemosDisabled\(\)\) return \{ refusal/.test(resolve));
  assert.ok(/loadDraftDemo\(match\.token\)/.test(resolve), "draft tokens go through the owner-only lookup");
});
check("order: servable → declared → switched on → body → limits (429, logged) → inside the demo → run", () => {
  const declared = at("demo.actions.find((a) => a.alias === alias)");
  const disabled = at("demo.settings.actionsDisabled.includes(alias)");
  const body = at("await readBody(request)", );
  const limit = at("GATEWAY_LIMITS.perVisitorPerMinute[action.kind]");
  const fence = at("await demoOwnsDatabase(demo, action.databaseId)");
  const run = at("await runRead(demo, action, visitor.id)");
  assert.ok(at("await resolveGatewayDemo(match)") < declared && declared < disabled && disabled < limit && limit < fence && fence < run);
  assert.ok(body < run);
  assert.ok(/actionsDisabled\.includes\(alias\)\) \{\s*logEvent\([^)]*"denied", "switched off"\);\s*return json\(403/.test(serve));
  assert.ok(/perVisitorPerMinute\[action\.kind\], 60\)\) \{\s*logEvent\([^)]*"limited", "visitor limit"\);\s*return json\(429/.test(serve));
  // L4: the fence guards every DATABASE kind; it is skipped only for kinds that carry no database.
  assert.ok(/\n\s*if \(isDatabaseKind\(action\.kind\) && !\(await demoOwnsDatabase\(demo, action\.databaseId\)\)\) \{\s*logEvent\([^)]*"denied", "database outside the demo"\);\s*return json\(403/.test(serve), "the fence guards every database kind");
  assert.ok(/perDemoPerHour, 3600\)\) \{\s*logEvent\([^)]*"limited"/.test(serve), "a demo-wide hourly backstop");
});
check("the fence: a database is the demo's only under the demo node, owned by its owner", () => {
  const actions = read("extensions/live-demos/server/actions.ts");
  const fence = actions.slice(actions.indexOf("export async function demoOwnsDatabase"), actions.indexOf("export function matchDatabase"));
  assert.ok(/contentType: "data", ownerId: demo\.ownerId/.test(fence));
  assert.ok(/findEnclosingDemo\(databaseId\)[\s\S]*enclosing\?\.id === demo\.contentId/.test(fence));
  assert.ok(/listDemoDatabases[\s\S]*collectSubtree\(demo\.contentId\)/.test(actions), "resolution looks inside the DEMO node, not the pointed site folder");
});
check("visitor-scoped reads never fall through to every row", () => {
  assert.ok(/if \(mine\.length === 0\) return \{ status: 200, body: \{ rows: \[\], total: 0 \}/.test(gateway));
  assert.ok(/draftedBy: "demo", draftedByRef: visitorId/.test(gateway));
});
check("a visitor's row is stamped as the demo's, never as AI-drafted", () => {
  assert.ok(/createRows\(action\.databaseId, live, 1, demo\.ownerId, null, \{ kind: "demo", ref: visitorId \}\)/.test(gateway));
  assert.equal(isAiDraftedRow({ draftedBy: "demo" }), false);
  assert.equal(isAiDraftedRow({ draftedBy: "mcp" }), true);
});
check("bodies are capped before parsing; errors alert the owner at most hourly", () => {
  assert.ok(/declared > GATEWAY_LIMITS\.maxBodyBytes/.test(gateway) && /byteLength\(text, "utf8"\) > GATEWAY_LIMITS\.maxBodyBytes/.test(gateway));
  assert.ok(/demo-gw-alert:\$\{demo\.contentId\}`, limit: 1, windowSeconds: 3600/.test(gateway));
  assert.ok(/demo-gw-error-alert:\$\{demo\.contentId\}`, limit: 1, windowSeconds: 3600/.test(gateway));
});

// ── 4. Drafts and routing ──────────────────────────────────────────────────
console.log("4. host");
const host = read("extensions/live-demos/server/host.ts");
check("/_dg/ paths reach the gateway BEFORE the GET-only check", () => {
  const entry = host.slice(host.indexOf("export async function serveDemoRequest"));
  const routed = entry.indexOf("if (isReservedDemoPath(new URL(request.url).pathname)) return serveGatewayRequest(request, match);");
  assert.ok(routed > 0 && routed < entry.indexOf('if (method !== "GET" && method !== "HEAD")'));
  assert.ok(entry.indexOf('if (match.kind === "none")') < routed, "never on DG's own origin");
});
check("drafts block third-party scripts unless the demo opts in; published sites are unchanged", () => {
  assert.ok(/draft && !thirdParty \? DRAFT_CSP : DEMO_CSP/.test(host));
  const draftCsp = host.slice(host.indexOf("export const DRAFT_CSP"), host.indexOf("\n", host.indexOf("export const DRAFT_CSP")));
  assert.ok(/script-src 'self'/.test(draftCsp) && !/script-src[^;]*\s\*[\s;]/.test(draftCsp), "no wildcard script source on drafts");
  assert.ok(!/baseHeaders\(true\)/.test(host), "every draft response passes the demo's switch");
  assert.equal(readDemoSettings({}).thirdPartyInDrafts, false, "off by default");
});
check("the SDK only ever calls its own origin", () => {
  assert.ok(DEMO_SDK_JS.includes('fetch("/_dg/api/" + encodeURIComponent(action)'));
  assert.equal((DEMO_SDK_JS.match(/credentials: "same-origin"/g) ?? []).length, 2, "both calls stay same-origin");
  assert.ok(!/credentials: "include"/.test(DEMO_SDK_JS));
  assert.ok(!/https?:\/\//.test(DEMO_SDK_JS), "no absolute URL in the SDK");
});

// ── 5. Releases, demo data, MCP, guidance ──────────────────────────────────
console.log("5. releases, data, MCP");
const service = read("extensions/live-demos/server/service.ts");
check("actions AND hooks are frozen into every release; a broken actions file blocks publishing", () => {
  // Actions resolve before the publish decides (the dependency check, §16.2, may sit between).
  const before = (body: string) => {
    const at = body.indexOf("const { actions, hooks } = await actionsForRelease(demo, ");
    return at > 0 && at < body.indexOf("if (preflight.blocked)");
  };
  assert.ok(before(service.slice(service.indexOf("export async function publishDemo"), service.indexOf("async function actionsForRelease"))), "garden publish");
  assert.ok(before(service.slice(service.indexOf("export async function commitBuildRelease"))), "build publish");
  assert.equal((service.match(/manifest: DemoManifest = \{ files: \{\}, actions, hooks \}/g) ?? []).length, 2);
  assert.ok(/severity: "block", code: "actions"/.test(service));
  const lookup = read("extensions/live-demos/server/demo-lookup.ts");
  assert.ok(/actions: Array\.isArray\(manifest\?\.actions\) \? manifest\.actions : \[\]/.test(lookup), "live sites run the RELEASE's actions, not the file");
});
check("clear / reset / delete / save-seed only touch databases inside the demo", () => {
  const data = read("extensions/live-demos/server/demo-data.ts");
  const run = data.slice(data.indexOf("export async function runDemoDataOp"));
  const matched = run.indexOf("matchDatabase(input.database, databases)");
  const fenced = run.indexOf("await demoOwnsDatabase(demo, db.id)");
  const firstWrite = Math.min(...["softDeleteRows(", "trashContent(", "uploadFile(", "createRows("].map((n) => run.indexOf(n)).filter((i) => i >= 0));
  assert.ok(matched > 0 && fenced > matched && firstWrite > fenced, "resolve inside the demo, fence, THEN mutate");
  assert.ok(/\n\s*if \(!\(await demoOwnsDatabase\(demo, db\.id\)\)\) return \{ ok: false/.test(run), "the fence is an unconditional guard");
  assert.ok(/listDemoDatabases\(demo\)/.test(run.slice(0, matched)));
  assert.ok(/!GATEWAY_WRITABLE_TYPES\.has\(c\.type\)/.test(data), "demo databases are created with plain columns only");
});
check("garden_demo_data is registered behind garden:demos", () => {
  const server = read("lib/domain/mcp/server.ts");
  assert.ok(/"garden_demo_data"[\s\S]{0,1200}requireCapability\(s, "garden:demos", "manage Live Demo databases"\) \?\? demoData\(/.test(server));
});
check("every AI surface hears how to give a demo a backend (one sentence)", () => {
  assert.ok(DEMO_SERVER_INSTRUCTIONS.includes(DEMO_BACKEND_GUIDANCE));
  assert.ok(demoWorkflowGuidance({ demoId: "d" }).includes(DEMO_BACKEND_GUIDANCE));
  assert.ok(claudeCodeSkillMarkdown().includes(DEMO_BACKEND_GUIDANCE));
  assert.ok(DEMO_BACKEND_GUIDANCE.includes('<script src="/_dg/sdk.js"></script>') && DEMO_BACKEND_GUIDANCE.includes(DEMO_ACTIONS_FILE));
});

console.log(`\ndemos:gateway:check passed (${passed} checks)`);
