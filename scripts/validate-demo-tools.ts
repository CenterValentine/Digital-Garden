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
 *
 * Pure + source pins; no database. Mutation-tested (see the PR).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  DEMO_SERVER_INSTRUCTIONS,
  describeDemoAddress,
  demoWorkflowGuidance,
} from "../extensions/live-demos/lib/ai-guidance";
import { MCP_CAPABILITIES } from "../lib/domain/mcp/capabilities";
import { redactDraftText, redactDraftUrl } from "../extensions/live-demos/lib/redact";
import { finishRender } from "../extensions/live-demos/lib/render-result";
import { checkDemoSite, resolveSiteReference } from "../extensions/live-demos/lib/site-check";
import { DGIGNORE_NAME, demoTextItemFor, isSyncFloorName, parseDgIgnore } from "../extensions/live-demos/lib/sync-rules";
import { finderName, holdsViaContents, isFinderKind, showsAsFolder } from "../lib/domain/sync/feed-logic";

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
  assert.ok(tools.includes("demoWorkflowGuidance({ demoId: demo.contentId })"));
  const readTool = read("lib/domain/mcp/tools/read.ts");
  assert.ok(/case "demo": \{[\s\S]*demoWorkflowGuidance\(/.test(readTool));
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
  assert.ok(read("components/settings/mcp/McpGrantFields.tsx").includes('"garden:demos": { label: "Live Demos"'));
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
  assert.ok(render.includes("const view = finishRender(raw);"), "the server renders through finishRender");
});
check("no browser library is part of DG (it ran Vercel's build out of memory)", () => {
  const pkg = JSON.parse(read("package.json")) as { dependencies?: Record<string, string> };
  for (const heavy of ["playwright-core", "playwright", "puppeteer", "puppeteer-core", "@sparticuz/chromium"]) {
    assert.equal(heavy in (pkg.dependencies ?? {}), false, `${heavy} must not be a runtime dependency`);
  }
  const render = read("extensions/live-demos/server/render.ts");
  assert.equal(/from "playwright|import\("playwright|from "puppeteer/.test(render), false, "the server never imports a browser library");
  assert.ok(render.includes('"demo-render-local.mjs"') && render.includes("/function?"), "dev runs a separate script; production calls a browser service over HTTP");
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

console.log(`\ndemos:tools:check passed (${passed} checks)`);
