/**
 * demos:tools:check — the AI tools for Live Demos (LIVE-DEMOS-PLAN §14.3).
 *
 * Pins:
 *  1. paths: normalized, traversal refused, every segment a usable URL name;
 *  2. what a path becomes: HTML page vs code file, the language;
 *  3. patch edits: exact text, exactly once, in order, all or nothing;
 *  4. search and line slicing;
 *  5. guidance: one source, desktop-first only once demos sync to Finder,
 *     the server instructions carry it, demo results end with it;
 *  8. Finder (L2b): the floor, .dgignore (additive only), text files in a
 *     demo become code items, a demo reaches the Mac as a plain folder, and
 *     every Finder entry point applies the rules;
 *  6. the operations: replacing needs the stamp you read, edits compare the
 *     stamp, AI publishes are recorded as AI, writes need the garden:demos
 *     grant, garden_read points at the tools, the grant has a label.
 *  7. rendering: one redaction for every backend, no browser library in DG,
 *     the backend order, never a blind AI;
 *  9. the Vercel Sandbox backend: off by default, the cost estimate, the
 *     monthly wall and its alerts, a fork per render, every session ledgered.
 * 10. a demo's files in DG: code and HTML items open in the code viewer (not
 *     the note editor), saves carry a body hash the route checks, the HTML
 *     preview runs on an opaque origin, client and server hash alike.
 *
 * Pure + source pins; no database. Mutation-tested (see the PR).
 */
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { textBodyHash } from "../lib/domain/content/text-body-hash";
import {
  applyDemoEdits,
  languageForName,
  parseDemoPath,
  searchDemoFiles,
  sliceLines,
  textKindForName,
} from "../extensions/live-demos/lib/site-files";
import {
  DEMOS_SYNC_TO_FINDER,
  DEMO_ROUTING_RULE,
  DEMO_SERVER_INSTRUCTIONS,
  WEB_PAGE_OUTSIDE_DEMO_NOTICE,
  describeDemoAddress,
  demoWorkflowGuidance,
  looksLikeWebPage,
} from "../extensions/live-demos/lib/ai-guidance";
import { MCP_CAPABILITIES } from "../lib/domain/mcp/capabilities";
import { redactDraftText, redactDraftUrl } from "../extensions/live-demos/lib/redact";
import { PLAYWRIGHT_RENDER_CODE, finishRender } from "../extensions/live-demos/lib/render-result";
import {
  SANDBOX_MONTHLY_CAP_USD,
  crossedSandboxAlerts,
  sandboxMonthStart,
  sandboxSessionCostUsd,
  sandboxWallAllows,
} from "../extensions/live-demos/lib/sandbox-cost";
import { PLATFORM_SETTINGS, resolvePlatformSetting } from "../lib/domain/platform-settings/registry";
import { checkDemoSite, resolveSiteReference } from "../extensions/live-demos/lib/site-check";
import { DGIGNORE_NAME, demoTextItemFor, isSyncFloorName, parseDgIgnore } from "../extensions/live-demos/lib/sync-rules";
import { finderName, holdsViaContents, isFinderKind, showsAsFolder } from "../lib/domain/sync/feed-logic";
import { splitTarPath, tarFiles, untarFiles } from "../extensions/live-demos/lib/tar";
import { DEMO_CHANGE_SOURCE_LABEL, TOOLCHAIN_DEFAULTS, isDemoChangeSource, packageJsonWantsBuild, readDemoSettings } from "../extensions/live-demos/lib/demo-settings";
import {
  WORKSPACE_FIRST_START_MESSAGE,
  WORKSPACE_IDLE_MS,
  WORKSPACE_MAX_SESSION_MS,
  demoIdOfWorkspace,
  looksLikeDevServer,
  readSpendAlert,
  runningWorkspaceCostUsd,
  SPEND_WEBHOOK_TRIP_PERCENT,
  workspaceSandboxName,
  workspaceStatusLine,
  workspaceStopReason,
  workspaceView,
} from "../extensions/live-demos/lib/workspace-policy";
import { buildListHash, checkBuildClaims } from "../extensions/live-demos/lib/build-claims";
import { verifyVercelSignature } from "../extensions/live-demos/lib/vercel-signature";
import { claudeCodeSkillMarkdown, toolchainPublishRefusal } from "../extensions/live-demos/lib/ai-guidance";
import { formatCode, formatParserFor } from "../lib/domain/content/format-code";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const read = (path: string) => readFileSync(path, "utf8");

console.log("1. paths");
check("normalized: leading ./ and slashes, doubled slashes, backslashes", () => {
  assert.deepEqual(parseDemoPath("./css//site.css"), { segments: ["css", "site.css"], path: "css/site.css" });
  assert.equal(parseDemoPath("/index.html").path, "index.html");
  assert.equal(parseDemoPath("img\\logo.png").path, "img/logo.png");
});
check("refused: empty, traversal, unusable names", () => {
  for (const bad of ["", "   ", "/", "../secret.js", "a/../b.js", "a/ b.js", `${"x".repeat(256)}.js`]) {
    assert.ok(parseDemoPath(bad).error, `should refuse ${JSON.stringify(bad)}`);
  }
});

console.log("\n2. what a path becomes");
check("HTML names become pages, everything else code files", () => {
  assert.equal(textKindForName("index.html"), "html");
  assert.equal(textKindForName("about.HTM"), "html");
  assert.equal(textKindForName("site.css"), "code");
  assert.equal(textKindForName("app.js"), "code");
});
check("languages by extension; unknown → text", () => {
  assert.equal(languageForName("site.css"), "css");
  assert.equal(languageForName("app.mjs"), "javascript");
  assert.equal(languageForName("App.tsx"), "tsx");
  assert.equal(languageForName("data.json"), "json");
  assert.equal(languageForName("notes.weird"), "text");
});

console.log("\n3. patch edits");
const html = "<h1>Hello</h1>\n<p>One</p>\n<p>Two</p>\n";
check("exact text, exactly once, in order", () => {
  const result = applyDemoEdits(html, [
    { oldText: "Hello", newText: "Hi" },
    { oldText: "<p>One</p>", newText: "<p>1</p>" },
  ]);
  assert.equal(result.text, "<h1>Hi</h1>\n<p>1</p>\n<p>Two</p>\n");
});
check("a later edit sees the earlier ones", () => {
  assert.equal(applyDemoEdits("a", [{ oldText: "a", newText: "b" }, { oldText: "b", newText: "c" }]).text, "c");
});
check("not found, ambiguous, empty and no-op edits are refused — nothing applied", () => {
  assert.equal(applyDemoEdits(html, [{ oldText: "Bye", newText: "x" }]).error?.index, 0);
  assert.match(applyDemoEdits(html, [{ oldText: "<p>", newText: "<p class=x>" }]).error?.reason ?? "", /more than once/);
  assert.ok(applyDemoEdits(html, [{ oldText: "", newText: "x" }]).error);
  assert.ok(applyDemoEdits(html, [{ oldText: "Hello", newText: "Hello" }]).error);
  const partial = applyDemoEdits(html, [{ oldText: "Hello", newText: "Hi" }, { oldText: "missing", newText: "x" }]);
  assert.equal(partial.text, undefined, "all or nothing");
  assert.equal(partial.error?.index, 1);
  assert.ok(applyDemoEdits(html, []).error);
});
check("deleting text with an empty newText works", () => {
  assert.equal(applyDemoEdits("a<b>c", [{ oldText: "<b>", newText: "" }]).text, "ac");
});

console.log("\n4. search and slicing");
const files = [
  { path: "index.html", text: "<h1>Acme</h1>\n<p>acme rocks</p>" },
  { path: "app.js", text: "const name = 'ACME';\nconsole.log(name);" },
];
check("plain search is case-insensitive by default; caseSensitive narrows it", () => {
  assert.equal(searchDemoFiles(files, "acme").matches.length, 3);
  assert.equal(searchDemoFiles(files, "acme", { caseSensitive: true }).matches.length, 1);
  assert.deepEqual(searchDemoFiles(files, "console").matches[0], { path: "app.js", line: 2, text: "console.log(name);" });
});
check("regex search; a bad regex is an error, not a crash", () => {
  assert.equal(searchDemoFiles(files, "^<h1>", { regex: true }).matches.length, 1);
  assert.ok(searchDemoFiles(files, "(", { regex: true }).error);
  assert.ok(searchDemoFiles(files, "").error);
});
check("line slices are numbered and say where the next part starts", () => {
  const sliced = sliceLines("a\nb\nc\nd", 2, 2);
  assert.equal(sliced.text, "2\tb\n3\tc");
  assert.equal(sliced.totalLines, 4);
  assert.equal(sliced.nextOffset, 4);
  assert.equal(sliceLines("a\nb", 1).nextOffset, null);
});

console.log("\n5. guidance (one source)");
check("never claims a desktop folder before demos sync to Finder", () => {
  const block = demoWorkflowGuidance({ demoId: "d1" });
  if (!DEMOS_SYNC_TO_FINDER) {
    assert.equal(/local folder|Finder/.test(block), false, "the tool-result block must not mention a local folder yet");
    assert.equal(/Finder/.test(DEMO_SERVER_INSTRUCTIONS), false, "the instructions must not mention Finder yet");
  } else {
    assert.ok(/DESKTOP/.test(DEMO_SERVER_INSTRUCTIONS), "desktop first once demos sync");
  }
  assert.ok(block.includes("garden_demo_render") && block.includes("garden_demo_publish"));
  assert.ok(/public address only changes when you publish/.test(block));
});
check("the desktop-folder claim follows the truth: demos sync to Finder only when the feed says so", () => {
  // DEMOS_SYNC_TO_FINDER may only be true once `demo` is a Finder kind
  // (lib/domain/sync/feed-logic.ts FINDER_KINDS) — L2b flips both together.
  const kinds = read("lib/domain/sync/feed-logic.ts").match(/export const FINDER_KINDS = \[([^\]]*)\]/)?.[1] ?? "";
  assert.equal(DEMOS_SYNC_TO_FINDER, /"demo"/.test(kinds), "DEMOS_SYNC_TO_FINDER must match whether demo is in FINDER_KINDS");
});
check("an unpublished demo's address is never presented as the draft", () => {
  const url = "http://acme-7f3k.demos.localhost:3015";
  const draft = describeDemoAddress("draft", url);
  assert.ok(/Not published yet/.test(draft) && /isn't available/.test(draft) && /garden_demo_render/.test(draft));
  assert.ok(/LIVE|Live at/.test(describeDemoAddress("live", url)) && /PUBLISHED release/.test(describeDemoAddress("live", url)));
  assert.ok(/has ended/.test(describeDemoAddress("expired", url)));
  const tools = read("lib/domain/mcp/tools/demos.ts");
  assert.equal(/Address when published/.test(tools), false);
  assert.equal((tools.match(/describeDemoAddress\(/g) ?? []).length, 3, "files, create and status all word the address by state");
  assert.ok(read("lib/domain/mcp/tools/read.ts").includes("describeDemoAddress(listing.demo.status, listing.demo.url)"));
});
check("toolchain demos are told to build on the desktop with the helper", () => {
  assert.ok(demoWorkflowGuidance({ demoId: "d1", toolchain: true }).includes("garden publish-demo d1 ./dist"));
});
check("the server instructions carry the demo paragraph and every tool it names exists", () => {
  const server = read("lib/domain/mcp/server.ts");
  assert.ok(/SERVER_INSTRUCTIONS = `[\s\S]*\$\{DEMO_SERVER_INSTRUCTIONS\}`/.test(server));
  for (const tool of DEMO_SERVER_INSTRUCTIONS.match(/garden_demo_[a-z]+/g) ?? []) {
    assert.ok(server.includes(`"${tool}",`), `${tool} is registered`);
  }
  assert.ok(/API keys/.test(DEMO_SERVER_INSTRUCTIONS));
});
check("demo results end with the guidance; garden_read points at the tools", () => {
  const tools = read("lib/domain/mcp/tools/demos.ts");
  assert.ok(tools.includes("demoWorkflowGuidance({ demoId: demo.contentId, toolchain, buildCommand, outputDir })"), "results carry the demo's toolchain settings");
  const readTool = read("lib/domain/mcp/tools/read.ts");
  assert.ok(/case "demo": \{[\s\S]*demoWorkflowGuidance\(/.test(readTool));
});

check("a website is a Live Demo: the routing rule reaches every surface that could take a web page", () => {
  assert.ok(/website, web page, landing page, mockup, prototype/.test(DEMO_ROUTING_RULE) && /never write it as a code item, upload it as an \.html file, or host it anywhere else/.test(DEMO_ROUTING_RULE));
  assert.ok(DEMO_SERVER_INSTRUCTIONS.includes(DEMO_ROUTING_RULE), "server instructions carry it");
  const server = read("lib/domain/mcp/server.ts");
  assert.ok(/Digital Garden: notes, folders, databases[^\n]*Live Demos \(websites/.test(server), "the first line names Live Demos");
  const desc = (tool: string) => server.match(new RegExp(`"${tool}",\\s*\\{[\\s\\S]{0,120}?description:\\s*"([^"]+)"`))?.[1] ?? "";
  assert.ok(/^Start a website: use this whenever the user asks for a website/.test(desc("garden_demo_create")), "garden_demo_create leads with WHEN");
  assert.ok(/Not for websites: a web page, mockup or prototype is a Live Demo \(garden_demo_create/.test(desc("garden_write_code")), "garden_write_code redirects pages");
  assert.ok(/a web page you wrote does not — that's a Live Demo \(garden_demo_create/.test(desc("garden_upload_file")), "garden_upload_file redirects pages");
});
check("a web page written outside a demo: the LIVE result says where it belongs (cached tool lists can't hide this)", () => {
  for (const page of [{ language: "html" }, { language: "HTM" }, { filename: "Preview.html" }, { mimeType: "text/html; charset=utf-8" }, { text: "<!DOCTYPE html><html>" }, { text: "  <!-- mock -->\n<html lang=en>" }]) {
    assert.ok(looksLikeWebPage(page), JSON.stringify(page));
  }
  for (const not of [{ language: "typescript", text: "const html = `<div>`;" }, { filename: "notes.md" }, { mimeType: "image/png" }, { text: "<div>snippet</div>" }]) {
    assert.equal(looksLikeWebPage(not), false, JSON.stringify(not));
  }
  assert.ok(WEB_PAGE_OUTSIDE_DEMO_NOTICE.includes(DEMO_ROUTING_RULE) && /isn't in your tool list[\s\S]*refresh the Digital Garden connector/.test(WEB_PAGE_OUTSIDE_DEMO_NOTICE), "it tells a stale client what to ask the user");
  const files = read("lib/domain/mcp/tools/files.ts");
  assert.ok(/if \(await findEnclosingDemo\(parentId\)\) return null;/.test(files), "pages INSIDE a demo are fine");
  assert.ok(/ok\(`\$\{notice\}\\n\\n\$\{text\}`, \{ \.\.\.structured, belongsInLiveDemo: true, notice \}\)/.test(files), "notice first in the text AND in structuredContent (some clients show only that)");
  assert.equal((files.match(/const notice = await webPageNotice\(/g) ?? []).length, 3, "code create, code overwrite, upload");
});

console.log("\n6. the operations");
check("replacing an existing file needs the stamp you read; edits compare it", () => {
  const ops = read("extensions/live-demos/server/ai-files.ts");
  assert.ok(/if \(!file\.expectUpdatedAt\) \{[\s\S]{0,200}action: "refused"/.test(ops), "replace without a stamp is refused");
  assert.ok(/new Date\(file\.expectUpdatedAt\)\.getTime\(\) !== new Date\(current\)\.getTime\(\)/.test(ops), "a stale stamp is refused");
  assert.ok(/new Date\(expectUpdatedAt\)\.getTime\(\) !== new Date\(read\.updatedAt \?\? 0\)\.getTime\(\)/.test(ops), "edit compares the stamp");
  assert.ok(ops.includes("MAX_DEMO_TEXT_BYTES"), "text size cap");
  assert.ok(ops.includes('publishDemo(demo, "ai")'), "AI publishes are recorded as AI (D3)");
  assert.ok(/buildDemoPayloadCreate\(input\.userId, [\s\S]*input\.parentId\)/.test(ops), "AI-created demos go through the same rules (never inside a demo)");
});
check("every demo write needs garden:demos; reads need nothing extra", () => {
  assert.ok((MCP_CAPABILITIES as readonly string[]).includes("garden:demos"));
  const server = read("lib/domain/mcp/server.ts");
  for (const tool of ["garden_demo_edit", "garden_demo_write", "garden_demo_delete", "garden_demo_create", "garden_demo_publish"]) {
    const start = server.indexOf(`"${tool}",`);
    const block = server.slice(start, server.indexOf("server.register", start + 1));
    assert.ok(/requireCapability\(s, "garden:demos"/.test(block), `${tool} checks garden:demos`);
  }
  assert.ok(read("components/settings/mcp/mcp-permissions.ts").includes('"garden:demos": { label: "Live Demos", group: "Build"'));
});

console.log("\n7. rendering never leaks a draft address");
const TOKEN = "k7m2q4zx2a3b5c6d7e2f3g4h5j"; // real tokens use a–z and 2–7
check("draft URLs and draft URLs inside messages are redacted; others untouched", () => {
  assert.equal(redactDraftUrl(`http://draft-${TOKEN}.demos.localhost:3016/missing.css?v=1`), "draft:/missing.css?v=1");
  assert.equal(redactDraftUrl("https://cdn.example.com/a.js"), "https://cdn.example.com/a.js");
  const message = `Refused to apply style from 'http://draft-${TOKEN}.demos.localhost:3016/missing.css' because its MIME type ('text/html') is not a supported stylesheet MIME type`;
  const redacted = redactDraftText(message);
  assert.equal(redacted.includes(TOKEN), false);
  assert.ok(redacted.includes("'draft:/missing.css'"));
  assert.equal(redactDraftText(`see https://draft-${TOKEN}.notetrellis.com/`), "see draft:/");
});
check("every backend's result goes through ONE redaction: finishRender", () => {
  const raw = {
    screenshot: "abc",
    title: `Draft at https://draft-${TOKEN}.notetrellis.com/`,
    finalUrl: `http://draft-${TOKEN}.demos.localhost:3015/about.html`,
    consoleErrors: [`Refused to apply style from 'http://draft-${TOKEN}.demos.localhost:3015/x.css'`],
    failedRequests: [{ url: `http://draft-${TOKEN}.demos.localhost:3015/x.css`, reason: "net::ERR_ABORTED" }],
  };
  const view = finishRender(raw);
  assert.ok(view);
  assert.equal(JSON.stringify(view).includes(TOKEN), false, "no draft token anywhere in the result");
  assert.equal(view?.shown, "draft:/about.html");
  assert.equal(finishRender({ consoleErrors: [] }), null, "no screenshot → no view");
  const many = finishRender({ screenshot: "x", consoleErrors: Array.from({ length: 50 }, (_, i) => `e${i}`) });
  assert.equal(many?.consoleErrors.length, 30, "capped");
  const render = read("extensions/live-demos/server/render.ts");
  assert.ok(render.includes("const view = finishRender(await render());"), "every backend renders through finishRender");
  assert.ok(/function reasonOf[\s\S]{0,120}redactDraftText\(/.test(render), "every failure reason is redacted too (stderr can quote the URL)");
});
check("no browser library is part of DG (it ran Vercel's build out of memory)", () => {
  const pkg = JSON.parse(read("package.json")) as { dependencies?: Record<string, string> };
  for (const heavy of ["playwright-core", "playwright", "puppeteer", "puppeteer-core", "@sparticuz/chromium"]) {
    assert.equal(heavy in (pkg.dependencies ?? {}), false, `${heavy} must not be a runtime dependency`);
  }
  for (const file of ["extensions/live-demos/server/render.ts", "extensions/live-demos/server/sandbox-render.ts"]) {
    assert.equal(/from "playwright|import\("playwright|from "puppeteer/.test(read(file)), false, `${file} never imports a browser library`);
  }
  assert.ok(PLAYWRIGHT_RENDER_CODE.startsWith('import { chromium } from "@playwright/test";'), "the Playwright program is text, run by another node");
  const render = read("extensions/live-demos/server/render.ts");
  assert.ok(render.includes('["--input-type=module", "-e", code]') && render.includes("runLocalPlaywright<RawDemoRender>(PLAYWRIGHT_RENDER_CODE") && render.includes("/function?"), "dev runs the program in a child process; a service is called over HTTP");
});
check("backend order: the free service, then the sandbox (if switched on), then dev Playwright", () => {
  const render = read("extensions/live-demos/server/render.ts");
  const browserless = render.indexOf('attempt("browserless"');
  const sandbox = render.indexOf('attempt("sandbox"');
  const local = render.indexOf('attempt("local"');
  assert.ok(browserless > 0 && browserless < sandbox && sandbox < local, "order");
  assert.ok(/const sandbox = await sandboxRenderAvailability\(\);\s*if \(sandbox\.ok\)/.test(render), "the sandbox only runs when available");
  assert.ok(/if \(process\.env\.NODE_ENV !== "production"\) \{\s*const done = await attempt\("local"/.test(render), "local Playwright never in production");
});
check("no browser → the browser-free check, never a blind AI", () => {
  const tools = read("lib/domain/mcp/tools/demos.ts");
  assert.ok(/if \(!shot\.view\) \{[\s\S]{0,200}checkDemoFiles\(demo\)/.test(tools));
  const issues = checkDemoSite([
    { path: "index.html", text: '<html><head><link rel="stylesheet" href="css/site.css"><link rel="stylesheet" href="missing.css"></head><body><img src="/img/logo.png"><a href="about">About</a><a href="gone.html">x</a><a href="https://x.com">ext</a><script src="app.js"></script></body></html>' },
    { path: "css/site.css", text: "body{background:url(../img/bg.jpg)} h1{background:url('/img/logo.png')}" },
    { path: "about.html", text: '<title>About</title><meta name="viewport" content="width=device-width">' },
    { path: "img/logo.png" },
  ]);
  const msgs = issues.map((i) => `${i.path}|${i.severity}|${i.message}`);
  assert.ok(msgs.some((m) => m.startsWith("index.html|error") && m.includes('"missing.css"')), "missing stylesheet");
  assert.ok(msgs.some((m) => m.startsWith("index.html|error") && m.includes('"app.js"')), "missing script");
  assert.ok(msgs.some((m) => m.startsWith("css/site.css|error") && m.includes("../img/bg.jpg")), "missing CSS url()");
  assert.ok(msgs.some((m) => m.startsWith("index.html|warn") && m.includes('"gone.html"')), "broken page link");
  assert.equal(msgs.some((m) => m.includes("logo.png") || m.includes('"about"') || m.includes("x.com") || m.includes("site.css\"")), false, "present, extension-less and external refs pass");
  assert.ok(msgs.some((m) => m === "index.html|warn|has no <title>") && msgs.some((m) => m.startsWith("index.html|warn|has no viewport")));
  assert.equal(msgs.some((m) => m.startsWith("about.html")), false);
  assert.equal(resolveSiteReference("a/b.html", "../c.css"), "c.css");
  assert.equal(resolveSiteReference("a/b.html", "//cdn.example.com/x.js"), null);
});

console.log("\n8. Finder (L2b)");
check("the floor: dependency folders and caches never sync, wherever they are", () => {
  for (const name of ["node_modules", "__pycache__", "bower_components", "jspm_packages"]) assert.ok(isSyncFloorName(name), name);
  for (const name of ["src", "dist", "modules", "node_modules2"]) assert.equal(isSyncFloorName(name), false, name);
});
check(".dgignore only adds; a line can't un-ignore the floor", () => {
  const rules = parseDgIgnore("# build output\ndist/\n*.log\n!node_modules\n!/node_modules/\n");
  assert.ok(rules.ignores("dist", true) && rules.ignores("dist/app.js", false));
  assert.ok(rules.ignores("logs/server.log", false));
  assert.equal(rules.ignores("src/app.js", false), false);
  assert.deepEqual(rules.overriddenFloor, ["!node_modules", "!/node_modules/"]);
  assert.equal(parseDgIgnore(null).ignores("anything.js", false), false);
});
check("text files in a demo become code items: known text, under 1 MB, valid UTF-8", () => {
  const enc = new TextEncoder();
  assert.equal(demoTextItemFor("styles.css", enc.encode("body{}"))?.text, "body{}");
  assert.ok(demoTextItemFor("index.html", enc.encode("<p>é</p>")));
  assert.ok(demoTextItemFor(DGIGNORE_NAME, enc.encode("dist/\n")));
  assert.equal(demoTextItemFor("logo.png", enc.encode("PNG")), null, "binaries stay files");
  assert.equal(demoTextItemFor("app.js", new Uint8Array([0xff, 0xfe, 0x00])), null, "invalid UTF-8 stays a file");
  assert.equal(demoTextItemFor("big.json", new Uint8Array(1024 * 1024 + 1)), null, "over 1 MB stays a file");
});
check("a demo reaches the Mac as a plain folder holding its files directly", () => {
  assert.ok(isFinderKind("demo") && showsAsFolder("demo") && !holdsViaContents("demo"));
  assert.equal(finderName({ title: "Acme Pitch", contentType: "demo" }), "Acme Pitch");
  const feed = read("lib/domain/sync/feed.ts");
  assert.ok(feed.includes('contentType: kind === "demo" ? "folder" : kind'), "the extension sees an ordinary folder");
  assert.ok(feed.includes("isFolder: showsAsFolder(kind)"));
});
check("every Finder entry point applies the rules; refusals say exactly \"excluded\"", () => {
  const create = read("lib/domain/sync/create.ts");
  assert.ok(/if \(isSyncFloorName\(request\.name\)\) return EXCLUDED;/.test(create), "create: floor first");
  assert.ok(/if \(housekeeping && request\.name !== DGIGNORE_NAME\) return EXCLUDED;/.test(create) && /if \(housekeeping && !demo\) return EXCLUDED;/.test(create), "create: .dgignore only inside a demo");
  assert.ok(/if \(decision\.excluded\) return EXCLUDED;/.test(create) && create.includes("createDemoTextNode("), "create: .dgignore/limits, then code items");
  assert.ok(create.includes('message: "excluded"'), "the extension maps exactly this word to \"stays on this Mac\"");
  const uploads = read("lib/domain/sync/uploads.ts");
  assert.ok(/isSyncFloorName\(request\.name \?\? ""\)\) return bad\("excluded"\)/.test(uploads) && /demoSyncDecision\(demo, name, false, new Uint8Array\(0\), request\.size\)/.test(uploads), "large uploads too");
  assert.ok(/if \(title !== null && isSyncFloorName\(title\)\)/.test(read("lib/domain/sync/writes.ts")), "renames can't sidestep the floor");
  const gate = read("extensions/live-demos/server/sync-gate.ts");
  assert.ok(/if \(name !== DGIGNORE_NAME\) \{[\s\S]{0,200}rules\.ignores\(relativePath, isFolder\)/.test(gate), ".dgignore can't hide itself");
  assert.ok(/kind: "sync-limit", at: \{ gte: since \}/.test(gate) && gate.includes("notifyOwners("), "limit alerts: at most hourly, to the owners");
});

console.log("\n9. the Vercel Sandbox backend");
check("off by default; a missing or bad stored value reads as OFF", () => {
  assert.equal(PLATFORM_SETTINGS["liveDemos.sandboxRender"].defaultValue, false);
  assert.equal(resolvePlatformSetting("liveDemos.sandboxRender", undefined), false);
  assert.equal(resolvePlatformSetting("liveDemos.sandboxRender", null), false);
  assert.equal(resolvePlatformSetting("liveDemos.sandboxRender", "true"), false, "a string never switches paid work on");
  assert.equal(resolvePlatformSetting("liveDemos.sandboxRender", 1), false);
  assert.equal(resolvePlatformSetting("liveDemos.sandboxRender", true), true);
  const avail = read("extensions/live-demos/server/sandbox-render.ts");
  assert.ok(/if \(!\(await getPlatformSetting\("liveDemos\.sandboxRender"\)\)\)/.test(avail), "checked on every render, uncached");
  assert.ok(/const wall = await checkSandboxWall\(\);\s*if \(!wall\.allowed\)/.test(avail), "the wall is checked before a session starts");
});
check("cost: 1-minute memory minimum, CPU as reported, worst case when not", () => {
  // The measured render (2026-12-07): 3.3 s, 4 GB, 2 vCPU, 4.19 s CPU → about $0.0016.
  const measured = sandboxSessionCostUsd({ durationMs: 3_339, memoryMb: 4096, vcpus: 2, activeCpuMs: 4_190 });
  assert.ok(measured > 0.0015 && measured < 0.0017, `measured render ≈ $0.0016, got ${measured}`);
  const unreported = sandboxSessionCostUsd({ durationMs: 120_000, memoryMb: 4096, vcpus: 2 });
  assert.ok(unreported > sandboxSessionCostUsd({ durationMs: 120_000, memoryMb: 4096, vcpus: 2, activeCpuMs: 1_000 }), "no CPU report → every vCPU busy");
  assert.equal(
    sandboxSessionCostUsd({ durationMs: 1_000, memoryMb: 4096, vcpus: 2, activeCpuMs: 0 }),
    sandboxSessionCostUsd({ durationMs: 60_000, memoryMb: 4096, vcpus: 2, activeCpuMs: 0 }),
    "memory is billed for at least a minute",
  );
});
check("the wall: refuses before the cap, never after it; alerts fire once per crossing", () => {
  assert.equal(SANDBOX_MONTHLY_CAP_USD, 5, "D19: $5/month");
  assert.equal(sandboxWallAllows(0), true);
  assert.equal(sandboxWallAllows(4.98), true);
  assert.equal(sandboxWallAllows(4.995), false, "a render that would cross the cap doesn't start");
  assert.equal(sandboxWallAllows(5), false);
  assert.deepEqual(crossedSandboxAlerts(2.4, 2.6), [0.5]);
  assert.deepEqual(crossedSandboxAlerts(2.6, 2.7), [], "already past 50% → no repeat");
  assert.deepEqual(crossedSandboxAlerts(4.4, 4.6), [0.9]);
  assert.deepEqual(sandboxMonthStart(new Date("2026-12-31T23:59:59Z")).toISOString(), "2026-12-01T00:00:00.000Z", "UTC calendar month");
});
check("a fork per render, stopped and ledgered whatever happens; the base is built once, in the background", () => {
  const sbx = read("extensions/live-demos/server/sandbox-render.ts");
  const api = read("extensions/live-demos/server/vercel-sandbox-api.ts");
  assert.ok(/forkSandbox\(credentials, RENDER_BASE_NAME, \{\s*persistent: false,\s*timeoutMs: RENDER_VM_TIMEOUT_MS/.test(sbx), "a non-persistent fork with a Vercel-side timeout");
  assert.ok(/\} finally \{\s*await stopAndRecord\(credentials, vm\.id,/.test(sbx), "every render VM is stopped and recorded, even on failure");
  assert.ok(/\} finally \{[\s\S]{0,120}await stopAndRecord\(credentials, base\.id,/.test(sbx), "the base build is recorded too");
  assert.ok(/getSandbox[\s\S]{0,200}resume: "false"/.test(api) && /getSandbox\(await auth\(\), RENDER_BASE_NAME\)/.test(sbx), "checking the base never starts (pays for) a session");
  assert.ok(/consumeRateLimit\(\{ key: "sandbox-render-base-build", limit: 1/.test(sbx) && /after\(build\)/.test(sbx), "one base build at a time, after the response");
  assert.ok(sbx.includes("google-chrome-stable_current_amd64.deb") && sbx.includes("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1"), "Ubuntu 26.04: Chrome from its .deb, no Playwright browser download");
  assert.ok(/env: \{ DEMO_RENDER_CONTEXT: JSON\.stringify\(context\), DEMO_RENDER_CHROME: CHROME_PATH \}/.test(sbx), "the draft address only enters the VM as one command's env");
  assert.ok(PLAYWRIGHT_RENDER_CODE.includes("executablePath: process.env.DEMO_RENDER_CHROME || undefined"), "the VM drives the installed Chrome; dev keeps Playwright's");
  const ledger = read("extensions/live-demos/server/sandbox-ledger.ts");
  assert.ok(ledger.includes("crossedSandboxAlerts(before, before + costUsd)") && ledger.includes('key: "sandbox-wall-alert", limit: 1, windowSeconds: 86_400'), "alerts: crossings, and once a day while the wall holds");
});
check("no @vercel/sandbox SDK: its methods are Workflow steps and DG's Workflow build swallows them", () => {
  const pkg = JSON.parse(read("package.json")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  assert.equal("@vercel/sandbox" in { ...pkg.dependencies, ...pkg.devDependencies }, false, "@vercel/sandbox must not be a dependency (PR #343: every preview build ran out of memory)");
  for (const file of ["extensions/live-demos/server/sandbox-render.ts", "extensions/live-demos/server/vercel-sandbox-api.ts", "extensions/live-demos/server/render.ts"]) {
    assert.equal(/from "@vercel\/sandbox|import\("@vercel\/sandbox/.test(read(file)), false, `${file} talks to Sandbox over REST, never the SDK`);
  }
  const api = read("extensions/live-demos/server/vercel-sandbox-api.ts");
  assert.ok(api.includes('"/v3/sandboxes"') && api.includes("/fork`") && api.includes("/stop`") && api.includes("wait: true, logs: true"), "the REST calls the backend needs (output only streams with logs: true)");
});
check("the switch lives in the admin panel, owner-only and audited", () => {
  const route = read("app/api/admin/platform-settings/route.ts");
  assert.ok((route.match(/await requireRole\("owner"\)/g) ?? []).length === 2, "GET and PATCH are owner-only");
  assert.ok(route.includes("AUDIT_ACTIONS.PLATFORM_SETTING_CHANGED"), "every change is audited");
  assert.ok(read("components/admin/AdminSidebar.tsx").includes('href: "/admin/live-demos"'), "reachable from the admin sidebar");
});

console.log("10. a demo's files in DG");
check("code and HTML items open in the code viewer, never the note editor", () => {
  const panel = read("components/content/content/MainPanelContent.tsx");
  const viewerBranch = panel.indexOf('} else if ((contentType === "code" || contentType === "html") && selectedContentId) {');
  const noteBranch = panel.indexOf("} else if (noteContent) {");
  assert.ok(viewerBranch > 0 && noteBranch > viewerBranch, "the code/html branch comes before the note editor's");
  assert.ok(/case "code":\s*setContentData\(data\.code/.test(panel) && /case "html":\s*setContentData\(data\.html/.test(panel), "their payloads reach the viewer");
});
check("saves carry the body hash, the route refuses a stale one, the preview can't reach DG", () => {
  const viewer = read("components/content/viewer/CodeContentViewer.tsx");
  assert.ok(viewer.includes('headers["X-Body-Hash"] = baseHashRef.current'), "every save sends the hash it loaded");
  assert.ok(/response\.status === 409\) \{\s*setState\("conflict"\)/.test(viewer), "a 409 stops and asks; it never retries over the other edit");
  const route = read("app/api/content/content/[id]/route.ts");
  assert.ok(route.includes("if (ifMatch && (existing.notePayload || textBody !== undefined))") && route.includes(": await textBodyHash(textBody"), "the precondition covers code and HTML payloads");
  assert.ok(route.includes("bodyHash: await textBodyHash(content.codePayload.code)") && route.includes("bodyHash: await textBodyHash(content.htmlPayload.html)"), "GET hands out the hash");
  assert.ok(route.includes("response.enclosingDemo = demo ?"), "GET names the enclosing demo");
  assert.ok(viewer.includes('sandbox="allow-scripts"') && !viewer.includes("allow-same-origin"), "the HTML preview runs on an opaque origin");
});

// ── L2c/L2d: toolchain demos, desktop builds, the cloud workspace ─────────

check("tar: what the workspace writes is what it reads back, long paths included", () => {
  const long = `src/${"deep/".repeat(30)}component.tsx`; // > 100 bytes: needs the ustar prefix
  const input = [
    { path: "index.html", content: Buffer.from("<h1>hi</h1>") },
    { path: "src/main.tsx", content: Buffer.from("naïve — ✓ 日本\n") },
    { path: long, content: Buffer.alloc(1500, 7) }, // crosses a 512-byte block
    { path: "empty.txt", content: Buffer.alloc(0) },
  ];
  const back = untarFiles(tarFiles(input, 1_700_000_000));
  assert.deepEqual(back.map((f) => f.path), input.map((f) => f.path));
  back.forEach((f, i) => assert.ok(f.content.equals(input[i].content), `${f.path} round-trips byte for byte`));
  assert.equal(splitTarPath("a".repeat(101)), null, "a 101-byte name with no folder can't be split");
  assert.ok(splitTarPath(long), "a long path splits at a slash");
});

check("demo settings: garbage reads as defaults, outputDir can't escape, build scripts are spotted", () => {
  const d = readDemoSettings("nonsense");
  assert.equal(d.toolchain, false);
  assert.equal(d.buildCommand, TOOLCHAIN_DEFAULTS.buildCommand);
  assert.equal(d.outputDir, TOOLCHAIN_DEFAULTS.outputDir);
  assert.deepEqual(d.workspace, {});
  assert.equal(readDemoSettings({ toolchain: "yes" }).toolchain, false, "only true is on");
  for (const bad of ["../etc", "/abs", "dist/../..", "a b"]) assert.equal(readDemoSettings({ outputDir: bad }).outputDir, "dist", bad);
  assert.equal(readDemoSettings({ outputDir: "build/web" }).outputDir, "build/web");
  assert.equal(packageJsonWantsBuild('{"scripts":{"build":"vite build"}}'), true);
  assert.equal(packageJsonWantsBuild('{"scripts":{"build":"  "}}'), false);
  assert.equal(packageJsonWantsBuild('{"scripts":{"dev":"vite"}}'), false);
  assert.equal(packageJsonWantsBuild("{not json"), false);
  for (const source of Object.keys(DEMO_CHANGE_SOURCE_LABEL)) assert.ok(isDemoChangeSource(source));
  assert.equal(isDemoChangeSource("toString"), false, "prototype keys aren't sources");
});

check("workspace policy: names, the idle/2-hour sweep, the dev-server refusal, the running estimate", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(demoIdOfWorkspace(workspaceSandboxName(id)), id);
  assert.equal(demoIdOfWorkspace("dg-toolchain-base"), null, "the base is never swept as an orphan");
  assert.equal(demoIdOfWorkspace(`demo-${id}-x`), null);
  const t0 = Date.parse("2026-12-08T10:00:00Z");
  const at = (ms: number) => new Date(t0 + ms).toISOString();
  assert.equal(workspaceStopReason({ startedAt: at(0), lastActivityAt: at(0) }, t0 + WORKSPACE_IDLE_MS - 1), null);
  assert.equal(workspaceStopReason({ startedAt: at(0), lastActivityAt: at(0) }, t0 + WORKSPACE_IDLE_MS), "idle");
  assert.equal(workspaceStopReason({ startedAt: at(0), lastActivityAt: at(WORKSPACE_MAX_SESSION_MS - 1000) }, t0 + WORKSPACE_MAX_SESSION_MS), "max-duration");
  assert.equal(workspaceStopReason({}, t0), "idle", "a session with no clock is stopped, never left running");
  for (const cmd of ["npm run dev", "pnpm dev", "npm start", "yarn preview", "npx vite", "next dev"]) assert.ok(looksLikeDevServer(cmd), cmd);
  for (const cmd of ["npm run build", "npm install", "vite build", "npx vite build", "npm test"]) assert.ok(!looksLikeDevServer(cmd), cmd);
  assert.equal(runningWorkspaceCostUsd({}, t0), 0);
  assert.ok(runningWorkspaceCostUsd({ startedAt: at(0) }, t0 + 3_600_000) > runningWorkspaceCostUsd({ startedAt: at(0) }, t0 + 60_000));
  assert.deepEqual(workspaceView({ created: true }), { state: "paused", startedAt: null, lastActivityAt: null, serving: false });
  assert.equal(workspaceView({ sessionId: "s", serving: true, gateSecret: "x", routeUrl: "https://r" }).serving, true);
  assert.ok(!JSON.stringify(workspaceView({ sessionId: "s", gateSecret: "SECRET", routeUrl: "https://ROUTE" })).match(/SECRET|ROUTE/), "the view never carries the gate secret or the sandbox route");
});

check("every workspace result says what's running; the first start is explained once", () => {
  for (const phase of ["running", "started", "resumed", "paused", "none"] as const) assert.ok(workspaceStatusLine(phase).startsWith("Cloud session: "), phase);
  assert.ok(workspaceStatusLine("started").includes(`pauses after ${WORKSPACE_IDLE_MS / 60_000} idle min`));
  assert.ok(workspaceStatusLine("paused").includes("nothing is running or billed"));
  assert.ok(WORKSPACE_FIRST_START_MESSAGE.includes("Finder folder needs no cloud workspace"));
  const tools = read("lib/domain/mcp/tools/demos.ts");
  assert.ok(/const parts: string\[\] = \[workspaceStatusLine\(run\.phase\)\]/.test(tools), "garden_demo_run's text starts with the status line");
  assert.ok(tools.includes("if (run.firstStart) parts.push(WORKSPACE_FIRST_START_MESSAGE)"));
  assert.ok(tools.includes("return ok(statusLine(demo) + text + guidance(demo)"), "garden_demo_files leads with it for toolchain demos");
  assert.ok(!/routeUrl|gateSecret/.test(tools), "no MCP result can carry the sandbox route or the gate secret");
});

check("toolchain guidance: one source, the desktop path first, the refusal names both routes", () => {
  const refusal = toolchainPublishRefusal({ demoId: "d1", toolchain: true });
  assert.ok(refusal.includes("garden publish-demo d1 ./dist") && refusal.includes("garden_demo_run"));
  assert.ok(refusal.indexOf("garden publish-demo") < refusal.indexOf("garden_demo_run"), "the free desktop route comes first");
  assert.ok(DEMO_SERVER_INSTRUCTIONS.includes("garden_demo_run") && DEMO_SERVER_INSTRUCTIONS.includes("only when no desktop is available"));
  assert.equal(read("desktop/resources/claude-plugin/plugins/digital-garden/skills/live-demos/SKILL.md"), claudeCodeSkillMarkdown(), "run pnpm demos:guidance");
  const service = read("extensions/live-demos/server/service.ts");
  assert.ok(/if \(demo\.settings\.toolchain\) \{\s*\/\/[^\n]*\n\s*const message = toolchainPublishRefusal/.test(service) || /if \(demo\.settings\.toolchain\) \{\s*const message = toolchainPublishRefusal/.test(service), "publishing a toolchain demo's sources is refused");
});

check("build uploads: the claimed list is checked, and the token pins it in any order", () => {
  const sha = "a".repeat(64);
  const ok = checkBuildClaims([{ path: "index.html", size: 10, sha256: sha }, { path: "assets/app.js", size: 5, sha256: sha.toUpperCase() }]);
  assert.equal(ok.error, undefined);
  assert.equal(ok.files?.[1].sha256, sha, "hashes are lower-cased");
  assert.ok(checkBuildClaims([{ path: "app.js", size: 1, sha256: sha }]).error?.includes("index.html"), "a build needs a top-level index.html");
  assert.ok(checkBuildClaims([{ path: "index.html", size: 1, sha256: sha }, { path: "index.html", size: 1, sha256: sha }]).error?.includes("twice"));
  assert.ok(checkBuildClaims([{ path: "index.html", size: 1, sha256: sha }, { path: "../x", size: 1, sha256: sha }]).error);
  assert.ok(checkBuildClaims([{ path: "index.html", size: 1.5, sha256: sha }]).error);
  assert.ok(checkBuildClaims([{ path: "index.html", size: 1, sha256: "zz" }]).error);
  assert.ok(checkBuildClaims([]).error);
  const a = { path: "index.html", size: 1, sha256: sha };
  const b = { path: "x.js", size: 2, sha256: sha };
  assert.equal(buildListHash([a, b]), buildListHash([b, a]));
  assert.notEqual(buildListHash([a, b]), buildListHash([a, { ...b, size: 3 }]));
  const upload = read("extensions/live-demos/server/build-upload.ts");
  assert.ok(upload.includes("entry.sha256 = crypto.createHash(\"sha256\").update(bytes)") && upload.includes("entry.text = bytes.toString(\"utf8\")"), "text is read back from storage for the secret scan, never trusted");
});

check("the spend webhook acts only on Vercel's signature", () => {
  const body = '{"type":"spend"}';
  const signature = createHmac("sha1", "s3cret").update(body).digest("hex");
  assert.ok(verifyVercelSignature(body, signature, "s3cret"));
  assert.ok(!verifyVercelSignature(body, signature, "other"));
  assert.ok(!verifyVercelSignature(`${body} `, signature, "s3cret"));
  assert.ok(!verifyVercelSignature(body, null, "s3cret"));
  const forgedWithEmptyKey = createHmac("sha1", "").update(body).digest("hex");
  assert.ok(!verifyVercelSignature(body, forgedWithEmptyKey, ""), "no secret configured → never verified, even when signed with the empty key");
  const sweep = read("extensions/live-demos/server/workspace-sweep.ts");
  assert.ok(sweep.indexOf("verifyVercelSignature(raw") < sweep.indexOf('setPlatformSetting("liveDemos.sandboxWorkspace", false'), "verify before switching anything off");
});

check("the spend webhook switches sandbox work off only at 100% of the budget (Vercel also sends 50% and 75%)", () => {
  // Vercel's documented budget.reached body, at each threshold it sends.
  const body = (thresholdPercent: number | undefined) =>
    JSON.stringify({
      id: "2qn7PZrx89yxY34vEZPD3",
      type: "budget.reached",
      createdAt: 1759449600000,
      payload: { budgetId: "budget_x", budgetAmount: 5, currentSpend: thresholdPercent === undefined ? 5 : (5 * thresholdPercent) / 100, teamId: "team_x", thresholdPercent, scope: "project", scopeId: "prj_x", scopeName: "dg-sandboxes" },
    });
  assert.equal(SPEND_WEBHOOK_TRIP_PERCENT, 100);
  assert.equal(readSpendAlert(body(50)).trip, false, "50% is a heads-up, not a stop");
  assert.equal(readSpendAlert(body(75)).trip, false, "75% is a heads-up, not a stop");
  assert.equal(readSpendAlert(body(99)).trip, false);
  assert.equal(readSpendAlert(body(100)).trip, true, "100% stops sandbox work");
  assert.equal(readSpendAlert(body(200)).trip, true, "every step past 100% stops it too");
  const full = readSpendAlert(body(100));
  assert.deepEqual([full.thresholdPercent, full.currentSpend, full.budgetAmount, full.scopeName], [100, 5, 5, "dg-sandboxes"], "the figures are read from inside the envelope's payload");
  assert.equal(readSpendAlert(body(undefined)).trip, true, "no threshold → fail toward stopping");
  assert.equal(readSpendAlert("not json").trip, true, "unreadable → fail toward stopping");
  assert.equal(readSpendAlert('{"thresholdPercent":"50"}').trip, true, "a threshold that isn't a number doesn't count");
  assert.equal(readSpendAlert('{"thresholdPercent":75}').trip, false, "a body without the envelope is read too");
  const sweep = read("extensions/live-demos/server/workspace-sweep.ts");
  const at = (needle: string) => sweep.indexOf(needle);
  assert.ok(at("verifyVercelSignature(raw") > 0 && at("verifyVercelSignature(raw") < at("readSpendAlert(raw)"), "verify the signature before reading the body");
  assert.ok(at("readSpendAlert(raw)") < at("if (!alert.trip)") && at("if (!alert.trip)") < at('setPlatformSetting("liveDemos.sandboxWorkspace", false'), "below the trip, nothing is switched off");
});

check("the sweep cron runs on GET (Vercel crons send GET) every 10 minutes, behind CRON_SECRET", () => {
  const route = read("app/api/cron/demo-workspaces/route.ts");
  assert.ok(/export const GET = handle/.test(route) && route.includes("Bearer ${process.env.CRON_SECRET}"));
  const crons = (JSON.parse(read("vercel.json")) as { crons: Array<{ path: string; schedule: string }> }).crons;
  assert.ok(crons.some((c) => c.path === "/api/cron/demo-workspaces" && c.schedule === "*/10 * * * *"));
});

check("opening a draft never starts a machine; the gate secret is added server-side", () => {
  const host = read("extensions/live-demos/server/host.ts");
  const fn = host.slice(host.indexOf("async function serveToolchainDraft"), host.indexOf("/** Entry point"));
  assert.ok(fn.length > 100, "serveToolchainDraft exists");
  assert.ok(!/runInWorkspace|ensureSession|resumeSandbox|createSandbox|forkSandbox/.test(fn), "no start or resume from the draft");
  assert.ok(fn.includes('"x-dg-gate": workspace.gateSecret'));
  assert.ok(/if \(demo\.settings\.toolchain\) return serveToolchainDraft/.test(host));
  const workspace = read("extensions/live-demos/server/workspace.ts");
  assert.ok(/req\.headers\["x-dg-gate"\] !== secret/.test(workspace) && workspace.includes('headers.host = "localhost:"'), "the gate refuses without the secret and presents localhost to the dev server");
  const panel = read("extensions/live-demos/components/LiveDemoSidebarPanel.tsx");
  assert.ok(!/useEffect\([^)]*startWorkspace/.test(panel), "the tab never starts a workspace on its own");
});

check("garden_demo_run needs garden:demos AND garden:demos-run (D16) and refuses build-free demos", () => {
  assert.ok((MCP_CAPABILITIES as readonly string[]).includes("garden:demos-run"), "the paid-machine grant exists");
  assert.ok(/"garden:demos-run": \{ label: "Run demo commands"/.test(read("components/settings/mcp/mcp-permissions.ts")), "the consent screen names it");
  const server = read("lib/domain/mcp/server.ts");
  assert.ok(
    /"garden_demo_run"[\s\S]{0,1400}requireCapability\(s, "garden:demos", "run commands for Live Demos"\) \?\?\s*requireCapability\(s, "garden:demos-run", "[^"]+"\) \?\?\s*demoRun\(/.test(server),
    "both grants are checked before demoRun",
  );
  const tools = read("lib/domain/mcp/tools/demos.ts");
  assert.ok(/if \(!demo\.settings\.toolchain && !input\.stop\) \{\s*return refuse\(/.test(tools));
  for (const fn of ["demoEdit", "demoWrite", "demoDelete"]) {
    const body = tools.slice(tools.indexOf(`export function ${fn}(`), tools.indexOf("export function", tools.indexOf(`export function ${fn}(`) + 10));
    assert.ok(body.includes('noteDemoChange(demo.contentId, "ai"'), `${fn} records "last changed from an AI"`);
  }
});

void (async () => {
  // The client (Web Crypto in the browser) and the route must agree byte for byte.
  for (const text of ["", "body { color: red }", "naïve — ✓ 日本\r\n"]) {
    assert.equal(await textBodyHash(text), createHash("sha256").update(text, "utf8").digest("hex"), `hash parity: ${JSON.stringify(text)}`);
  }
  passed += 1;
  console.log("  ✓ textBodyHash is SHA-256 of the UTF-8 text, the same on both ends");

  // Format: the parser follows the file, and a minified page comes out one rule/tag per line.
  assert.equal(formatParserFor("html", null, "index.html"), "html");
  assert.equal(formatParserFor("code", "css", "styles.css"), "css");
  assert.equal(formatParserFor("code", null, "app.mjs"), "babel");
  assert.equal(formatParserFor("code", null, "main.tsx"), "typescript");
  assert.equal(formatParserFor("code", null, "site.webmanifest"), "json");
  assert.equal(formatParserFor("code", null, "notes.txt"), null);
  const minified =
    '<!doctype html><html lang="en"><head><style>:root{--ink:#202922}body{margin:0;color:var(--ink)}</style></head>' +
    "<body><main><h1>Hi</h1><script>const a=[1,2];console.log(a.map(x=>x*2))</script></main></body></html>";
  const pretty = await formatCode(minified, "html");
  assert.ok(pretty.split("\n").length > 15, "minified HTML is broken onto many lines");
  assert.ok(/\n\s+body \{\n\s+margin: 0;/.test(pretty), "inline <style> is formatted too");
  assert.ok(/console\.log\(a\.map\(\(x\) => x \* 2\)\)/.test(pretty), "inline <script> is formatted too");
  assert.equal(await formatCode(pretty, "html"), pretty, "formatting is stable");
  await assert.rejects(formatCode("body { color: ", "css"), "a syntax error throws (the viewer shows it) instead of mangling the file");
  const viewer = read("components/content/viewer/CodeContentViewer.tsx");
  assert.ok(/view\.dispatch\(\{ changes: \{ from: 0, to: view\.state\.doc\.length, insert: formatted \} \}\)/.test(viewer), "format goes through the editor, so undo and autosave cover it");
  assert.ok(viewer.includes("if (view.state.doc.toString() !== before || formatted === before) return;"), "typing during a format isn't overwritten");
  passed += 1;
  console.log("  ✓ Format runs Prettier on HTML (with inline CSS/JS), CSS, JS/TS, JSON and Markdown, through the editor");
  console.log(`\ndemos:tools:check passed (${passed} checks)`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
