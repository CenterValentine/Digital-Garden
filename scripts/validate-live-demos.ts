/**
 * demos:host:check — Live Demos run AI-written scripts on a public origin.
 * This gate pins the rules that keep that origin apart from DG's, and the
 * rules that decide what a demo publishes and when it is served.
 *
 * Pins (LIVE-DEMOS-PLAN.md §3, §4):
 *  1. host classification: which hosts are demo hosts, draft tokens, labels;
 *  2. proxy ordering: the demo branch runs BEFORE the /api and asset skips,
 *     and the demo-host route 404s on every non-demo host (both sides);
 *  3. request paths: traversal and encoded slashes never resolve;
 *  4. addresses: slug rules, the reserved draft- prefix, the suffix alphabet;
 *  5. tree → site: what publishes, at which path, collisions, resources;
 *  6. preflight: missing index and leaked secrets block; hints only warn;
 *  7. servability: expiry/pause/kill per request; draft tokens lapse;
 *  8. what never reaches a public demo: share pages, non-file items;
 *  9. a demo never inside a demo (create, move, duplicate) and what "+ New"
 *     hides inside one (owner, 2026-12-05).
 *
 * Pure + source pins; no database. Mutation-tested (see the PR).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyDemoHost,
  demoHostRewritePath,
  DRAFT_TOKEN_PATTERN,
  isDemoHostInternalPath,
  resolveSitePath,
  siteFilePathFromRequest,
} from "../extensions/live-demos/lib/host";
import { buildDemoSlug, checkDemoSlug, randomDemoSuffix, slugifyDemoPrefix } from "../extensions/live-demos/lib/slug";
import { planDemoPaths, type DemoTreeNode } from "../extensions/live-demos/lib/paths";
import { preflightDemo } from "../extensions/live-demos/lib/preflight";
import { demoServability, draftTokenUsable, effectiveDemoStatus } from "../extensions/live-demos/lib/servability";
import { newDraftToken } from "../extensions/live-demos/lib/token";
import { demoMimeType } from "../extensions/live-demos/lib/mime";
import {
  CREATE_IDS_HIDDEN_INSIDE_DEMO,
  filterCreateMenuInsideDemo,
  wouldNestDemo,
} from "../lib/domain/content/demo-nesting";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const read = (path: string) => readFileSync(path, "utf8");
const ORIGIN = "notetrellis.com";
const TOKEN = "abcdefghijklmnopqrstuvwxyz"; // 26 chars of the base32 alphabet

console.log("1. host classification");
check("DG's own hosts and unrelated hosts are never demo hosts", () => {
  for (const host of ["davidvalentine.org", "thinketh.is", "localhost:3015", "evil-notetrellis.com", "notetrellis.com.evil.io"]) {
    assert.equal(classifyDemoHost(host, ORIGIN).kind, "none", host);
  }
});
check("no configured origin → nothing is a demo host", () => {
  assert.equal(classifyDemoHost("acme-7f3k.notetrellis.com", "").kind, "none");
  assert.equal(classifyDemoHost("acme-7f3k.notetrellis.com", undefined).kind, "none");
});
check("the apex, a live slug, a draft token", () => {
  assert.equal(classifyDemoHost("notetrellis.com", ORIGIN).kind, "apex");
  assert.deepEqual(classifyDemoHost("Acme-7F3K.NoteTrellis.com:443", ORIGIN), { kind: "live", slug: "acme-7f3k" });
  assert.deepEqual(classifyDemoHost(`draft-${TOKEN}.notetrellis.com`, ORIGIN), { kind: "draft", token: TOKEN });
});
check("anything else under the origin is still a demo host (invalid), never DG", () => {
  for (const host of ["a.b.notetrellis.com", "draft-short.notetrellis.com", "-bad.notetrellis.com", "www.notetrellis.com", `draft-${TOKEN.toUpperCase()}x.notetrellis.com`]) {
    assert.equal(classifyDemoHost(host, ORIGIN).kind, "invalid", host);
  }
});
check("local dev origin works on *.localhost with a port", () => {
  assert.deepEqual(classifyDemoHost("acme-7f3k.demos.localhost:3015", "demos.localhost"), { kind: "live", slug: "acme-7f3k" });
  assert.equal(classifyDemoHost("localhost:3015", "demos.localhost").kind, "none");
});
check("draft tokens are 26 base32 chars and the generator matches", () => {
  for (let i = 0; i < 200; i += 1) {
    const token = newDraftToken();
    assert.ok(DRAFT_TOKEN_PATTERN.test(token), token);
  }
  assert.notEqual(newDraftToken(), newDraftToken());
});

console.log("\n2. proxy ordering and route isolation");
check("the demo branch is the first thing proxy() does", () => {
  const proxy = read("proxy.ts");
  const body = proxy.slice(proxy.indexOf("export async function proxy("));
  const demoAt = body.indexOf("classifyDemoHost(");
  const apiSkipAt = body.indexOf('pathname.startsWith("/api/")');
  const nonceAt = body.indexOf("generateNonce()");
  assert.ok(demoAt > 0, "proxy() must classify the demo host");
  assert.ok(apiSkipAt > 0 && demoAt < apiSkipAt, "demo branch must precede the /api and asset skip");
  assert.ok(demoAt < nonceAt, "demo branch must precede tenant/session work");
  assert.ok(/if \(demoHost\.kind !== "none"\) \{[\s\S]{0,200}NextResponse\.rewrite\(/.test(body), "every demo-host request is rewritten");
  assert.ok(/if \(isDemoHostInternalPath\(pathname\)\) \{\s*return new NextResponse\("Not found", \{ status: 404 \}\);/.test(body), "the internal route 404s elsewhere");
});
check("the route handler re-checks the Host header itself", () => {
  const route = read("app/demo-host/[[...path]]/route.ts");
  assert.ok(route.includes("serveDemoRequest(request)"));
  const host = read("extensions/live-demos/server/host.ts");
  assert.ok(/if \(match\.kind === "none"\) return new Response\("Not found", \{ status: 404 \}\);/.test(host));
});
check("rewrite targets and the internal-path test agree", () => {
  assert.equal(demoHostRewritePath("/img/a.png"), "/demo-host/img/a.png");
  assert.equal(demoHostRewritePath("/"), "/demo-host/");
  assert.ok(isDemoHostInternalPath("/demo-host"));
  assert.ok(isDemoHostInternalPath("/demo-host/index.html"));
  assert.equal(isDemoHostInternalPath("/demo-hostile"), false);
  assert.equal(isDemoHostInternalPath("/content/demo-host"), false);
});
check("public responses never sit in the shared CDN cache; drafts send no referrer", () => {
  const host = read("extensions/live-demos/server/host.ts");
  assert.equal(/s-maxage|"public,|public, max-age/.test(host), false, "no shared caching of demo responses");
  assert.ok(host.includes('draft ? "no-referrer"'));
  assert.ok(host.includes('"X-Robots-Tag", "noindex, nofollow"'));
});

console.log("\n3. request paths");
check("directories resolve to index.html", () => {
  assert.equal(siteFilePathFromRequest("/"), "index.html");
  assert.equal(siteFilePathFromRequest("/demo-host/"), "index.html");
  assert.equal(siteFilePathFromRequest("/demo-host/docs/"), "docs/index.html");
  assert.equal(siteFilePathFromRequest("/demo-host/img/logo%20mark.png"), "img/logo mark.png");
});
check("traversal, encoded slashes and NUL never resolve", () => {
  for (const path of ["/demo-host/../secret", "/demo-host/a/%2e%2e/b", "/demo-host/a%2Fb.js", "/demo-host/a%00.js", "/demo-host/%E0%A4%A"]) {
    assert.equal(siteFilePathFromRequest(path), null, path);
  }
});
check("site path fallback: exact, dir index, .html, then SPA index for extension-less only", () => {
  const files = new Set(["index.html", "about.html", "docs/index.html", "app.js"]);
  const has = (p: string) => files.has(p);
  assert.equal(resolveSitePath("app.js", has), "app.js");
  assert.equal(resolveSitePath("docs", has), "docs/index.html");
  assert.equal(resolveSitePath("about", has), "about.html");
  assert.equal(resolveSitePath("dashboard/settings", has), "index.html");
  assert.equal(resolveSitePath("missing.css", has), null);
});

console.log("\n4. addresses");
check("slug rules", () => {
  assert.ok(checkDemoSlug("acme-support-7f3k").valid);
  for (const bad of ["", "Acme", "-acme", "acme-", "ac--me", "a.b", "www", "draft-acme", "x".repeat(64)]) {
    assert.equal(checkDemoSlug(bad).valid, false, bad);
  }
});
check("names become prefixes; suffixes avoid ambiguous characters", () => {
  assert.equal(slugifyDemoPrefix("Acme — Support Portal!"), "acme-support-portal");
  assert.equal(slugifyDemoPrefix("Café Olé"), "cafe-ole");
  assert.equal(buildDemoSlug("", "ab23"), "demo-ab23");
  for (let i = 0; i < 200; i += 1) assert.ok(/^[2-9a-hjkmnp-z]{4}$/.test(randomDemoSuffix()));
  assert.ok(checkDemoSlug(buildDemoSlug("x".repeat(80), "ab23")).valid, "long names still give a valid label");
});

console.log("\n5. tree → site");
const ROOT = "root";
const tree: DemoTreeNode[] = [
  { id: ROOT, parentId: null, title: "Acme demo", contentType: "demo" },
  { id: "h1", parentId: ROOT, title: "index", contentType: "html" },
  { id: "c1", parentId: ROOT, title: "styles", contentType: "code", codeLanguage: "css" },
  { id: "c2", parentId: ROOT, title: "app.js", contentType: "code", codeLanguage: "javascript" },
  { id: "f1", parentId: ROOT, title: "img", contentType: "folder" },
  { id: "u1", parentId: "f1", title: "logo", contentType: "file", fileName: "logo.png" },
  { id: "n1", parentId: ROOT, title: "Assistant charter", contentType: "note" },
  { id: "n2", parentId: "n1", title: "hidden.html", contentType: "html" },
  { id: "d1", parentId: ROOT, title: "Leads", contentType: "data" },
  { id: "w1", parentId: ROOT, title: "Route ticket", contentType: "workflow" },
  { id: "x1", parentId: null, title: "elsewhere.html", contentType: "html" },
];
check("html, code and files publish at their tree paths", () => {
  const plan = planDemoPaths(ROOT, tree);
  assert.deepEqual(
    plan.entries.map((e) => e.path),
    ["app.js", "img/logo.png", "index.html", "styles.css"],
  );
});
check("resources never publish, and their children aren't walked", () => {
  const plan = planDemoPaths(ROOT, tree);
  assert.deepEqual(plan.skipped.map((s) => s.nodeId).sort(), ["d1", "n1", "w1"]);
  assert.equal(plan.entries.some((e) => e.nodeId === "n2" || e.nodeId === "x1"), false);
});
check("collisions and unusable names are reported, not silently dropped", () => {
  const plan = planDemoPaths(ROOT, [
    ...tree,
    { id: "h2", parentId: ROOT, title: "index.html", contentType: "html" },
    { id: "h3", parentId: ROOT, title: "a/b", contentType: "html" },
  ]);
  assert.deepEqual(plan.collisions, [{ path: "index.html", nodeIds: ["h1", "h2"] }]);
  assert.equal(plan.invalid[0]?.nodeId, "h3");
});

console.log("\n6. preflight");
const okPlan = planDemoPaths(ROOT, tree);
check("a clean site passes; resources show as info", () => {
  const result = preflightDemo(okPlan, [{ path: "index.html", size: 10, text: "<h1>Hi</h1><div class='desk-somethinglongenough-to-look-keyish'></div>" }]);
  assert.equal(result.blocked, false);
  assert.ok(result.issues.every((i) => i.severity === "info"));
});
check("no index.html blocks", () => {
  const plan = planDemoPaths(ROOT, tree.filter((n) => n.id !== "h1"));
  assert.equal(preflightDemo(plan, []).blocked, true);
});
check("leaked secrets block; public browser keys and localhost only warn", () => {
  const stripe = preflightDemo(okPlan, [{ path: "app.js", size: 40, text: `const k = "sk_live_${"a1".repeat(12)}";` }]);
  assert.equal(stripe.blocked, true);
  const anthropic = preflightDemo(okPlan, [{ path: "app.js", size: 40, text: `x="sk-ant-api03-${"z".repeat(30)}"` }]);
  assert.equal(anthropic.blocked, true);
  const pem = preflightDemo(okPlan, [{ path: "k.txt", size: 40, text: "-----BEGIN RSA PRIVATE KEY-----" }]);
  assert.equal(pem.blocked, true);
  const soft = preflightDemo(okPlan, [{ path: "app.js", size: 40, text: `fetch("http://localhost:3000"); key="AIza${"b".repeat(35)}"` }]);
  assert.equal(soft.blocked, false);
  assert.deepEqual(soft.issues.filter((i) => i.severity === "warn").map((i) => i.code).sort(), ["localhost-link", "public-key"]);
});
check("oversized files block", () => {
  assert.equal(preflightDemo(okPlan, [{ path: "v.mp4", size: 26 * 1024 * 1024 }]).blocked, true);
});

console.log("\n7. servability");
const now = new Date("2026-12-03T12:00:00Z");
const live = { status: "live", expiresAt: new Date("2026-12-10T00:00:00Z"), currentReleaseId: "r1" };
check("live with a release and a future expiry serves", () => {
  assert.deepEqual(demoServability(live, now), { servable: true });
  assert.deepEqual(demoServability({ ...live, expiresAt: null }, now), { servable: true });
});
check("expired at the instant, paused, unpublished, killed", () => {
  assert.equal(demoServability({ ...live, expiresAt: now }, now).reason, "expired");
  assert.equal(demoServability({ ...live, status: "paused" }, now).reason, "paused");
  assert.equal(demoServability({ ...live, status: "draft" }, now).reason, "unpublished");
  assert.equal(demoServability({ ...live, currentReleaseId: null }, now).reason, "unpublished");
  assert.equal(demoServability(live, now, true).reason, "disabled");
});
check("draft tokens lapse; the sidebar shows expiry", () => {
  assert.equal(draftTokenUsable({ expiresAt: new Date(now.getTime() + 1) }, now), true);
  assert.equal(draftTokenUsable({ expiresAt: now }, now), false);
  assert.equal(draftTokenUsable(null, now), false);
  assert.equal(effectiveDemoStatus({ status: "live", expiresAt: now }, now), "expired");
});

console.log("\n8. what never reaches a public demo");
check("share pages refuse demos and .env items; the host serves only release/draft entries", () => {
  assert.ok(/contentType === "shortcut" \|\| content\.contentType === "demo" \|\| content\.contentType === "env"\) \{\s*notFound\(\);/.test(read("app/share/[id]/page.tsx")));
  const host = read("extensions/live-demos/server/host.ts");
  assert.ok(host.includes("demo.manifest ?? {}"), "live requests read only the release manifest");
  assert.ok(host.includes("site.plan.entries"), "draft requests read only planned entries");
});
check("raw TypeScript/JSX is served as text, never as script", () => {
  assert.equal(demoMimeType("a.tsx"), "text/plain; charset=utf-8");
  assert.equal(demoMimeType("a.js"), "text/javascript; charset=utf-8");
  assert.equal(demoMimeType("a.unknown", "image/png"), "image/png");
});

console.log("\n9. a demo never inside a demo; + New inside a demo");
check("the rule: only a demo-holding item into a demo subtree is refused", () => {
  assert.equal(wouldNestDemo({ targetInsideDemo: true, movingContainsDemo: true }), true);
  assert.equal(wouldNestDemo({ targetInsideDemo: true, movingContainsDemo: false }), false);
  assert.equal(wouldNestDemo({ targetInsideDemo: false, movingContainsDemo: true }), false);
});
check("every seam that sets a parent asks the rule", () => {
  const move = read("lib/domain/content/move-content.ts");
  assert.ok(/demoNestingRefusal\(\{ targetParentId: storageTargetParentId \?\? targetParentId, movingId: contentId \}\)/.test(move), "move service (web, drag, Finder)");
  assert.ok(/if \(demoRefusal\) return fail\(/.test(move));
  const create = read("extensions/live-demos/server/create.ts");
  assert.ok(/demoNestingRefusal\(\{ targetParentId: parentId, creatingDemo: true \}\)/.test(create), "demo create");
  assert.ok(/if \(nesting\) return \{ error: \{ code: "VALIDATION_ERROR", message: nesting \} \};/.test(create), "demo create refuses on the answer");
  assert.ok(read("app/api/content/content/route.ts").includes("buildDemoPayloadCreate(session.user.id, body.demo, parentId || null)"), "create route passes the parent");
  const nesting = read("lib/domain/content/demo-nesting.server.ts");
  assert.ok(nesting.includes(".sort((a, b) => b.depth - a.depth)"), "beside the OUTERMOST demo");
  assert.ok(read("extensions/live-demos/server/routes.ts").includes("parentId = enclosing.parentId"), "the dialog's location steps outside");
});
check("a duplicated demo is a new draft at a fresh address", () => {
  const dup = read("app/api/content/content/duplicate/route.ts");
  assert.ok(dup.includes("duplicateDemoPayloadCreate("));
  assert.equal((dup.match(/demoPayload: true/g) ?? []).length, 2, "both duplicate queries load the demo payload");
  const create = read("extensions/live-demos/server/create.ts");
  assert.ok(/status: "draft",\s*expiresAt: original\.expiresAt/.test(create));
  assert.ok(create.includes("!(await isDemoSlugTaken(candidate))"));
});
check("+ New inside a demo hides people, Reader, AI image and Live Demo; uploads stay", () => {
  const menu = [
    { id: "new-file-upload" },
    { id: "add-people-target" },
    { id: "new-reader", submenu: [{ id: "reader-open-library" }] },
    { id: "new-ai", submenu: [{ id: "new-ai-image" }] },
    { id: "new-code-menu", submenu: [{ id: "new-code" }, { id: "new-html" }, { id: "live-demos-new" }] },
  ];
  assert.deepEqual(filterCreateMenuInsideDemo(menu), [
    { id: "new-file-upload" },
    { id: "new-code-menu", submenu: [{ id: "new-code" }, { id: "new-html" }] },
  ]);
  assert.ok(read("components/content/menu-items/new-content-menu.tsx").includes("isCreateTargetInsideDemo(normalizedParentId) ? filterCreateMenuInsideDemo(items) : items"));
});
check("the hidden ids still exist where the menus define them (a rename can't un-hide)", () => {
  const where: Record<string, string> = {
    "add-people-target": "components/content/menu-items/new-content-menu.tsx",
    "new-ai-image": "components/content/menu-items/new-content-menu.tsx",
    "new-reader": "extensions/reader/client.tsx",
    "live-demos-new": "extensions/live-demos/client.tsx",
  };
  assert.deepEqual([...CREATE_IDS_HIDDEN_INSIDE_DEMO].sort(), Object.keys(where).sort());
  for (const [id, file] of Object.entries(where)) assert.ok(read(file).includes(`id: "${id}"`), `${id} in ${file}`);
});

console.log(`\ndemos:host:check passed (${passed} checks)`);
