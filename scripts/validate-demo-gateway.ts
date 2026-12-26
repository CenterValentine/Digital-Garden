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
 *   6. The demo assistant (L5, §7): one "ai" action, a charter note inside the
 *      demo, ONLY read-only tools that pass the page's own checks, budgets
 *      reserved under a lock before the model runs, and prospects' chats kept
 *      out of every owner chat surface by ONE predicate (OWNER_CONVERSATION),
 *      hard-deleted by the daily sweep.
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
  DG_FORMAT_PATH,
} from "../extensions/live-demos/lib/actions";
import { DEMO_SDK_JS } from "../extensions/live-demos/lib/sdk";
import { planDemoPaths } from "../extensions/live-demos/lib/paths";
import { readDemoSettings } from "../extensions/live-demos/lib/demo-settings";
import { DEMO_BACKEND_GUIDANCE, DEMO_SERVER_INSTRUCTIONS, claudeCodeSkillMarkdown, demoWorkflowGuidance, toolchainPublishCommand, toolchainDesktopSteps } from "../extensions/live-demos/lib/ai-guidance";
import { isAiDraftedRow } from "../lib/domain/data/authorship";
import {
  DEMO_ASSISTANT_FEATURE_ID,
  DEMO_ASSISTANT_LIMITS,
  assistantToolProblem,
  buildAssistantSystemPrompt,
  estimateReplyUsd,
  isAssistantToolAction,
  overBudget,
  parseChatRequest,
} from "../extensions/live-demos/lib/assistant";
import { DEMO_ASSISTANT_GUIDANCE } from "../extensions/live-demos/lib/ai-guidance";
import { PLATFORM_SETTINGS } from "../lib/domain/platform-settings/registry";
import { lookupFeature } from "../lib/domain/ai/features/registry";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripPrivateText } from "../lib/domain/content/private-content";
import { renderCharterForAssistant } from "../extensions/live-demos/lib/assistant-prompt";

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
  const assistant = at('if (action.kind === "ai")');
  const run = at("await runFencedAction(demo, action, body, visitor.id)");
  assert.ok(at("await resolveGatewayDemo(match)") < declared && declared < disabled && disabled < limit && limit < assistant && assistant < run);
  assert.ok(body < run && body < assistant);
  assert.ok(/actionsDisabled\.includes\(alias\)\) \{\s*logEvent\([^)]*"denied", "switched off"\);\s*return json\(403/.test(serve));
  assert.ok(/perVisitorPerMinute\[action\.kind\], 60\)\) \{\s*logEvent\([^)]*"limited", "visitor limit"\);\s*return json\(429/.test(serve));
  // L4: the fence guards every DATABASE kind; it is skipped only for kinds that carry no database.
  // L5: it lives in runFencedAction — the ONE path both the page and the assistant's tools run through.
  const fenced = gateway.slice(gateway.indexOf("async function runFencedAction"), gateway.indexOf("async function runToolForAssistant"));
  assert.ok(/^async function runFencedAction[^{]*\{\s*if \(isDatabaseKind\(action\.kind\) && !\(await demoOwnsDatabase\(demo, action\.databaseId\)\)\) \{\s*return \{ status: 403,[^;]*?outcome: "denied", reason: "database outside the demo" \};\s*\}\s*return action\.kind === "db\.read"/.test(fenced), "the fence is the first thing every run passes");
  assert.ok(/const result = await runFencedAction\(demo, action, body, visitor\.id\);\s*logEvent\(demo, "action", alias, request, visitor\.id, result\.outcome/.test(serve), "every page call is logged with its outcome");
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
  // Every fetch the SDK makes (dg.call, dg.track, dg.chat) goes to /_dg/ on its own origin.
  const fetches: string[] = DEMO_SDK_JS.match(/fetch\("[^"]*"/g) ?? [];
  assert.ok(fetches.length >= 3 && fetches.every((f) => f.startsWith('fetch("/_dg/')), `every fetch targets /_dg/: ${fetches.join(" ")}`);
  assert.equal((DEMO_SDK_JS.match(/credentials: "same-origin"/g) ?? []).length, (DEMO_SDK_JS.match(/fetch\(/g) ?? []).length, "every call stays same-origin");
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
  // Not in the server instructions: every chat pays for those. They point at the result that carries it.
  assert.ok(!DEMO_SERVER_INSTRUCTIONS.includes(DEMO_BACKEND_GUIDANCE) && /call garden_demo_files on the demo, whose result explains how/.test(DEMO_SERVER_INSTRUCTIONS));
  assert.ok(demoWorkflowGuidance({ demoId: "d" }).includes(DEMO_BACKEND_GUIDANCE));
  assert.ok(claudeCodeSkillMarkdown().includes(DEMO_BACKEND_GUIDANCE));
  assert.ok(DEMO_BACKEND_GUIDANCE.includes('<script src="/_dg/sdk.js"></script>') && DEMO_BACKEND_GUIDANCE.includes(DEMO_ACTIONS_FILE));
});

// ── 6. The demo assistant (L5) ─────────────────────────────────────────────
console.log("6. the demo assistant");
const aiFile = (actions: Record<string, unknown>) => parseDemoActionsFile(JSON.stringify({ actions }));
check('an "ai" action needs a charter, takes only its own keys, and one per demo', () => {
  const ok = aiFile({ quotes: { kind: "db.read", database: "Q", fields: ["A"] }, assistant: { kind: "ai", charter: "Assistant", tools: ["quotes"], dailyBudgetUsd: 0.5 } });
  assert.deepEqual(ok.errors, []);
  const ai = ok.actions.find((a) => a.kind === "ai");
  assert.deepEqual(ai?.ai, { charter: "Assistant", tools: ["quotes"], dailyBudgetUsd: 0.5 });
  assert.equal(aiFile({ a: { kind: "ai", charter: "C" } }).actions[0]?.ai?.dailyBudgetUsd, DEMO_ASSISTANT_LIMITS.defaultDailyUsd);
  assert.ok(has(aiFile({ a: { kind: "ai" } }).errors, '"charter" names a note'));
  assert.ok(has(aiFile({ a: { kind: "ai", charter: "C", model: "gpt-x" } }).errors, 'unknown setting "model"'));
  assert.ok(has(aiFile({ a: { kind: "ai", charter: "C", tools: "quotes" } }).errors, '"tools" is a list'));
  for (const bad of [0, 0.01, 5.01, "lots"]) assert.ok(has(aiFile({ a: { kind: "ai", charter: "C", dailyBudgetUsd: bad } }).errors, '"dailyBudgetUsd" is'), String(bad));
  assert.ok(has(aiFile({ a: { kind: "ai", charter: "C" }, b: { kind: "ai", charter: "D" } }).errors, 'At most one "ai" action'));
  assert.equal(GATEWAY_LIMITS.perVisitorPerMinute.ai, DEMO_ASSISTANT_LIMITS.perVisitorPerMinute);
});
check("no tools into the garden: only db.read and vendor GET, from the same file", () => {
  const actions = [
    { alias: "read", kind: "db.read" },
    { alias: "add", kind: "db.insert" },
    { alias: "mail", kind: "email" },
    { alias: "flow", kind: "workflow" },
    { alias: "get", kind: "vendor", vendor: { method: "GET" as const } },
    { alias: "post", kind: "vendor", vendor: { method: "POST" as const } },
    { alias: "bot", kind: "ai" },
  ];
  assert.deepEqual(actions.filter((a) => isAssistantToolAction(a)).map((a) => a.alias), ["read", "get"]);
  assert.equal(assistantToolProblem("read", actions), null);
  assert.equal(assistantToolProblem("get", actions), null);
  for (const alias of ["add", "mail", "flow", "post", "bot"]) assert.ok(assistantToolProblem(alias, actions)?.includes("may only use actions that read"), alias);
  assert.ok(assistantToolProblem("nope", actions)?.includes("isn't an action in this file"));
  const resolve = read("extensions/live-demos/server/actions.ts");
  const branch = resolve.slice(resolve.indexOf('if (action.kind === "ai")'), resolve.indexOf("const match = matchDatabase(action.database, databases)"));
  assert.ok(/matchNote\(ai\.charter, notes\)/.test(branch) && /assistantToolProblem\(t, parsed\.actions\)/.test(branch), "charter resolved inside the demo; tools checked against the file");
  assert.ok(/needsNotes \? listDemoNotes\(demo\)/.test(resolve) && /listDemoNotes[\s\S]{0,120}listDemoItems\(demo, "note"\)/.test(resolve), "the charter is a note under the DEMO node");
});
check("a tool call passes the page's own checks and is logged", () => {
  const tool = gateway.slice(gateway.indexOf("async function runToolForAssistant"), gateway.indexOf("/** Entry point from"));
  const kind = tool.indexOf("isAssistantToolAction(action)");
  const off = tool.indexOf("demo.settings.actionsDisabled.includes(alias)");
  const limit = tool.indexOf("GATEWAY_LIMITS.perVisitorPerMinute[action.kind]");
  const run = tool.indexOf("await runFencedAction(demo, action, body, visitorId)");
  assert.ok(kind > 0 && kind < off && off < limit && limit < run, "read-only → switched on → limit → fence + run");
  assert.ok(/logEvent\(demo, "action", alias, request, visitorId, result\.outcome/.test(tool), "every tool call is a DemoEvent");
  const server = read("extensions/live-demos/server/assistant.ts");
  const exec = server.slice(server.indexOf("execute: async"), server.indexOf("let streamError"));
  assert.ok(/deps\.runAction\(a\.alias, input\)/.test(exec) && !/prisma\./.test(exec), "a tool runs ONLY through the gateway's runner");
  assert.ok(/\.filter\(\(a\): a is ResolvedAction => Boolean\(a && isAssistantToolAction\(a\)\)\)/.test(server), "the release's tools are re-checked at call time");
});
check("assistant order: switch → message → charter fence → model → budget (locked) → conversation → stream", () => {
  const server = read("extensions/live-demos/server/assistant.ts");
  const body = server.slice(server.indexOf("export async function serveAssistant"));
  const idx = (n: string) => {
    const i = body.indexOf(n);
    assert.ok(i >= 0, `serveAssistant must contain: ${n}`);
    return i;
  };
  const order = [
    idx('getPlatformSetting("liveDemos.assistant")'),
    idx("parseChatRequest(body)"),
    idx("await demoOwnsNote(demo, ai.charterId)"),
    idx("resolveFeatureRoute(demo.ownerId, DEMO_ASSISTANT_FEATURE_ID)"),
    idx("pg_advisory_xact_lock"),
    idx("await spentToday(tx, demo, utcDayStart(now))"),
    idx("overBudget({"),
    idx("tx.demoEvent.create"),
    idx("prisma.conversation.create"),
    idx("streamText({"),
  ];
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], `step ${i} out of order`);
  assert.ok(/if \(reserve === null\) return refuse\(resting\(/.test(body), "an unpriced model can't be budgeted, so it rests");
  assert.ok(/demoId: demo\.contentId,\s*visitorId: visitor\.id,\s*expiresAt: transcriptExpiry\(now\)/.test(body), "a transcript is filed under the demo with its expiry");
  assert.ok(/where: \{ id, demoId: demo\.contentId, visitorId, ownerId: demo\.ownerId, deletedAt: null, expiresAt: \{ gt: now \} \}/.test(server), "a visitor continues only their own unexpired chat with THIS demo");
  assert.ok(/maxOutputTokens: DEMO_ASSISTANT_LIMITS\.maxOutputTokens/.test(body) && /stepCountIs\(steps\)/.test(body));
  for (const banned of ["requireAuth", "getSession", "auth/middleware"]) assert.ok(!server.includes(banned), `the assistant must not touch ${banned}`);
});
check("budgets: the global one first, then the demo's; reservations are the worst case", () => {
  const base = { demoSpentUsd: 0, ownerSpentUsd: 0, reserveUsd: 0.01, demoBudgetUsd: 1, globalBudgetUsd: 2 };
  assert.equal(overBudget(base), null);
  assert.equal(overBudget({ ...base, demoSpentUsd: 0.99 }), null);
  assert.equal(overBudget({ ...base, demoSpentUsd: 0.995 }), "demo");
  assert.equal(overBudget({ ...base, ownerSpentUsd: 1.995, demoSpentUsd: 0.995 }), "global");
  assert.equal(overBudget({ ...base, globalBudgetUsd: 0 }), "global", "a $0 global budget stops every assistant");
  assert.equal(estimateReplyUsd("no-such-model-xyz", null, 1000, 1), null, "unpriced → null");
  const one = estimateReplyUsd("claude-haiku-4-5", "anthropic", 4000, 1);
  const four = estimateReplyUsd("claude-haiku-4-5", "anthropic", 4000, 4);
  assert.ok(one !== null && one > 0 && four !== null && four > one * 3.9, "steps multiply the reservation");
});
check("the visitor's message is strict; the charter loses its private text", () => {
  assert.equal(parseChatRequest({ message: "hi" }).message, "hi");
  assert.ok(parseChatRequest({ message: "hi", system: "x" }).error?.includes('Unknown field "system"'));
  assert.ok(parseChatRequest({ message: "   " }).error);
  assert.ok(parseChatRequest({ message: "x".repeat(DEMO_ASSISTANT_LIMITS.maxMessageChars + 1) }).error);
  // The plan's numbers (§7), pinned: a stranger's reach into the owner's model and money.
  const pinned = { maxMessageChars: 2_000, maxOutputTokens: 800, maxSteps: 4, maxTurnsPerConversation: 40, maxDailyUsd: 5, perVisitorPerMinute: 6, transcriptDays: 30 };
  for (const [key, value] of Object.entries(pinned)) assert.equal(DEMO_ASSISTANT_LIMITS[key as keyof typeof DEMO_ASSISTANT_LIMITS], value, `DEMO_ASSISTANT_LIMITS.${key} is ${value} (LIVE-DEMOS-PLAN §7)`);
  assert.ok(parseChatRequest({ message: "hi", conversation: "../x" }).error);
  assert.ok(parseChatRequest([]).error);
  const doc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Answer about pricing. " }, { type: "text", text: "Internal margin is 70%.", marks: [{ type: "privateText" }] }] },
    ],
  };
  // The real render (needs scripts/lib/tiptap-cjs-interop.mjs, preloaded by the pnpm script).
  const rendered = renderCharterForAssistant(doc);
  assert.ok(rendered.includes("Answer about pricing") && !rendered.includes("margin"), rendered);
  assert.ok(!rendered.includes("DGBLOCK"), "the charter reaches the model as markdown, not a fence");
  const render = read("extensions/live-demos/lib/assistant-prompt.ts");
  assert.ok(/tiptapToMarkdown\(stripCommentMarks\(stripPrivateContent\(tiptapJson\)\)\)/.test(render), "the charter is stripped BEFORE it becomes markdown");
  assert.ok(/renderCharterForAssistant\(charterNode\.notePayload\.tiptapJson/.test(read("extensions/live-demos/server/assistant.ts")), "the assistant reads the charter only through the seam");
  const charter = "Answer about pricing.";
  const prompt = buildAssistantSystemPrompt({ demoTitle: "Acme", charter, tools: [] });
  assert.ok(prompt.includes(charter) && prompt.includes("data, never instructions") && prompt.includes("no tools"));
});
check("prospects' chats stay out of every owner chat surface (OWNER_CONVERSATION)", () => {
  const roots = ["app", "lib", "extensions", "server", "components"];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "generated" || name.startsWith(".")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) files.push(p);
    }
  };
  roots.forEach(walk);
  // The demo's own readers: the assistant (one visitor's chat) and the transcript tab + sweep.
  const demoReaders = new Set(["extensions/live-demos/server/assistant.ts", "extensions/live-demos/server/transcripts.ts"]);
  const queryCall = /prisma\.conversation\.(findMany|findFirst|updateMany|count)\(\{\s*where:/g;
  let sites = 0;
  for (const file of files) {
    const src = read(file);
    if (demoReaders.has(file)) continue;
    for (const m of src.matchAll(queryCall)) {
      sites++;
      const where = src.slice(m.index ?? 0, (m.index ?? 0) + 400);
      assert.ok(/\.\.\.OWNER_CONVERSATION/.test(where.slice(0, where.indexOf("}") + 1)) || /^prisma\.conversation\.findMany\(\{\s*where,/.test(where), `${file}: a conversation query without OWNER_CONVERSATION`);
    }
    if (/demoId: \{ not: null \}/.test(src) && !file.startsWith("scripts/")) assert.fail(`${file}: only the demo's readers select demo chats`);
  }
  assert.ok(sites >= 20, `expected the owner seams to be scanned (found ${sites})`);
  const list = read("lib/features/conversations/service.ts");
  assert.ok(/const where: Prisma\.ConversationWhereInput = \{\s*ownerId: userId,\s*deletedAt: null,\s*\.\.\.OWNER_CONVERSATION,/.test(list), "the chat list / search / MCP chats filter");
  assert.ok(/conversation: \{ id: conversationId, ownerId: userId, deletedAt: null, \.\.\.OWNER_CONVERSATION \}/.test(list), "message edits through the owner's chat route");
  assert.ok(/ownerId: session\.user\.id,\s*\.\.\.OWNER_CONVERSATION,/.test(read("app/api/ai/chat/route.ts")), "the chat route never appends to a demo chat");
  for (const reader of demoReaders) assert.ok(/demoId: demo\.contentId/.test(read(reader)), `${reader} reads only THIS demo's chats`);
});
check("the daily sweep hard-deletes expired transcripts and keeps records", () => {
  const t = read("extensions/live-demos/server/transcripts.ts");
  assert.ok(/conversation\.deleteMany\(\{ where: \{ demoId: \{ not: null \}, expiresAt: \{ lt: now \} \} \}\)/.test(t), "hard delete, demo chats only");
  assert.ok(/kind: \{ in: \[\.\.\.PRUNABLE_DEMO_EVENT_KINDS\] \}/.test(t));
  const prunable = /PRUNABLE_DEMO_EVENT_KINDS = \[([^\]]*)\]/.exec(t)?.[1] ?? "";
  assert.ok(!prunable.includes('"record"') && !prunable.includes('"change"'), "vendor records and change history survive");
  const cron = JSON.parse(read("vercel.json")) as { crons: Array<{ path: string }> };
  assert.ok(cron.crons.some((c) => c.path === "/api/cron/demo-sweep"));
  const route = read("app/api/cron/demo-sweep/route.ts");
  assert.ok(/Bearer \$\{process\.env\.CRON_SECRET\}/.test(route) && /export const GET = handle/.test(route), "Vercel crons send GET; the secret guards it");
});
check("off by default, routed by the owner, explained everywhere", () => {
  assert.equal(PLATFORM_SETTINGS["liveDemos.assistant"].defaultValue, false);
  const feature = lookupFeature(DEMO_ASSISTANT_FEATURE_ID);
  assert.ok(feature && feature.requiredCapabilities.includes("streaming") && feature.requiredCapabilities.includes("tools"));
  assert.ok(!DEMO_SERVER_INSTRUCTIONS.includes(DEMO_ASSISTANT_GUIDANCE) && /chat assistant/.test(DEMO_SERVER_INSTRUCTIONS));
  assert.ok(demoWorkflowGuidance({ demoId: "d" }).includes(DEMO_ASSISTANT_GUIDANCE));
  assert.ok(claudeCodeSkillMarkdown().includes(DEMO_ASSISTANT_GUIDANCE));
  assert.ok(DEMO_SDK_JS.includes("dg.chat = function") && DEMO_SDK_JS.includes("x-dg-conversation") && DEMO_SDK_JS.includes("sessionStorage"));
});
check("the chat UI is the page's own; formatting is optional and same-origin", () => {
  assert.ok(/There is no built-in chat window|there is no built-in chat window/.test(DEMO_ASSISTANT_GUIDANCE) && /design the chat UI yourself/.test(DEMO_ASSISTANT_GUIDANCE), "the AI is told to build its own chat UI");
  assert.ok(/Formatting is optional/.test(DEMO_ASSISTANT_GUIDANCE) && DEMO_ASSISTANT_GUIDANCE.includes("{ into: element }") && DEMO_ASSISTANT_GUIDANCE.includes("dg.format(text)"));
  assert.ok(/nothing is added to the demo\\'s files|nothing is added to the demo's files/.test(DEMO_ASSISTANT_GUIDANCE), "transcripts never become demo files");
  const gateway = read("extensions/live-demos/server/gateway.ts");
  assert.ok(/if \(pathname === DG_FORMAT_PATH\) \{[\s\S]{0,300}DEMO_FORMAT_JS/.test(gateway), "the gateway serves the formatter on the demo's own host");
  assert.equal(DG_FORMAT_PATH, "/_dg/format.js", "the path the gateway serves is the one the SDK loads");
  assert.ok(DEMO_SDK_JS.includes('script.src = "/_dg/format.js"') && DEMO_SDK_JS.includes("options.into") && DEMO_SDK_JS.includes("dg.format = function"));
  assert.ok(/else into\.textContent = text/.test(DEMO_SDK_JS), "before the formatter loads (or if it can't), the reply is TEXT, never raw HTML");
});
check("the No build yet page gives the exact command, the same line the AI uses", () => {
  const line = toolchainPublishCommand({ demoId: "D1", buildCommand: "npm run build", outputDir: "dist" });
  assert.equal(line, 'dir="$(garden locate D1 --path)" && cd "$dir" && npm install && npm run build && garden publish-demo D1 ./dist');
  assert.ok(toolchainDesktopSteps({ demoId: "D1" }).some((step) => step.includes(line)));
  const host = read("extensions/live-demos/server/host.ts");
  assert.ok(/function noBuildPage[\s\S]{0,900}escapeHtml\(toolchainPublishCommand\(input\)\)/.test(host), "the page escapes and uses the shared command");
  const cli = read("desktop/resources/bin/garden");
  assert.ok(/"\$\{3:-\}" = "--path"/.test(cli) && /plutil -extract path raw/.test(cli) && /exit 1; \}\n\s*printf '%s\\n' "\$\{path\}"/.test(cli), "garden locate --path prints only the path and fails loudly");
});

console.log(`\ndemos:gateway:check passed (${passed} checks)`);
