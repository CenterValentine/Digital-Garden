/**
 * Live smoke for the Live Demo MCP tools (LIVE-DEMOS-PLAN §14.3), against a
 * running local server. Dev database only.
 *
 *   GARDEN_MCP_URL=http://localhost:3016/api/mcp \
 *   GARDEN_MCP_TOKEN=<token with garden:demos> \
 *   GARDEN_MCP_TOKEN_NO_DEMOS=<token without it> \
 *   SMOKE_PARENT_ID=<a folder the user owns> \
 *   tsx scripts/smoke-mcp-demos.ts
 *
 * Prints one line per check and never prints a token.
 */

import http from "node:http";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const url = process.env.GARDEN_MCP_URL ?? "http://localhost:3015/api/mcp";
const token = process.env.GARDEN_MCP_TOKEN ?? "";
const tokenNoDemos = process.env.GARDEN_MCP_TOKEN_NO_DEMOS ?? "";
const parentId = process.env.SMOKE_PARENT_ID ?? "";

let failures = 0;
let passes = 0;
function expect(ok: boolean, label: string, detail?: unknown) {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `  [${JSON.stringify(detail)?.slice(0, 300)}]`}`);
}

type Result = { isError?: boolean; content?: Array<{ type: string; text?: string; data?: string }>; structuredContent?: Record<string, unknown> };
const text = (r: Result) => (r.content ?? []).map((c) => c.text ?? "").join("\n");
const sc = (r: Result) => r.structuredContent ?? {};

async function connect(bearer: string): Promise<Client> {
  const client = new Client({ name: "demo-smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } }));
  return client;
}

async function main() {
  if (!token || !parentId) throw new Error("GARDEN_MCP_TOKEN and SMOKE_PARENT_ID are required");
  const client = await connect(token);
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as Result;

  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["garden_demo_check", "garden_demo_render", "garden_demo_files", "garden_demo_read", "garden_demo_search", "garden_demo_edit", "garden_demo_write", "garden_demo_delete", "garden_demo_create", "garden_demo_publish"]) {
    expect(tools.includes(t), `tool listed: ${t}`);
  }

  // Create
  const created = await call("garden_demo_create", { parentId, title: "MCP Smoke Demo" });
  const demoId = sc(created).demoId as string;
  expect(!created.isError && Boolean(demoId) && sc(created).status === "draft", "create: a draft demo with starter files", text(created));
  expect(/How to work on this demo/.test(text(created)), "create: the result ends with the workflow guidance");
  const inner = await call("garden_demo_create", { parentId: demoId, title: "Nested" });
  expect(Boolean(inner.isError) && /can't go inside another Live Demo/.test(text(inner)), "create: never inside another demo", text(inner));

  // A web page written as a plain code item: the LIVE result says it belongs in a Live Demo
  // (an AI on a cached, pre-demo tool list did exactly this, 2026-12-07).
  const page = "<!doctype html><html><head><title>Stray</title></head><body>hi</body></html>";
  const stray = await call("garden_write_code", { parentId, title: "MCP Smoke Stray Page", language: "html", code: page });
  expect(
    !stray.isError && sc(stray).belongsInLiveDemo === true && /^This is a web page/.test(text(stray)) && /refresh the Digital Garden connector/.test(text(stray)),
    "write_code: an HTML page outside a demo is told it belongs in a Live Demo",
    text(stray).slice(0, 200),
  );
  const ts = await call("garden_write_code", { parentId, title: "MCP Smoke Script", language: "typescript", code: "export const x = 1;" });
  expect(!ts.isError && sc(ts).belongsInLiveDemo === undefined, "write_code: ordinary code gets no notice", text(ts).slice(0, 200));
  expect(/^Start a website: use this whenever/.test((await client.listTools()).tools.find((t) => t.name === "garden_demo_create")?.description ?? ""), "garden_demo_create's description leads with WHEN");

  // List + read
  const listed = await call("garden_demo_files", { demoId });
  const paths = ((sc(listed).files as Array<{ path: string }>) ?? []).map((f) => f.path);
  expect(paths.includes("index.html") && paths.includes("styles.css"), "files: index.html and styles.css by path", paths);
  const readIndex = await call("garden_demo_read", { demoId, path: "index.html" });
  const stamp = sc(readIndex).updatedAt as string;
  expect(Boolean(stamp) && /<h1>MCP Smoke Demo<\/h1>/.test(text(readIndex)) && /\t<!doctype html>/.test(text(readIndex)), "read: numbered lines and an updatedAt", text(readIndex).slice(0, 200));

  // Edit
  const edited = await call("garden_demo_edit", { demoId, path: "index.html", expectUpdatedAt: stamp, edits: [{ oldText: "<h1>MCP Smoke Demo</h1>", newText: "<h1>Edited by MCP</h1>" }] });
  expect(!edited.isError && Boolean(sc(edited).updatedAt), "edit: exact-text patch applied", text(edited));
  const stale = await call("garden_demo_edit", { demoId, path: "index.html", expectUpdatedAt: stamp, edits: [{ oldText: "Edited", newText: "Stale" }] });
  expect(Boolean(stale.isError) && /changed since you read it/.test(text(stale)), "edit: a stale stamp is refused", text(stale));
  const ambiguous = await call("garden_demo_edit", { demoId, path: "index.html", expectUpdatedAt: sc(edited).updatedAt, edits: [{ oldText: "<", newText: "[" }] });
  expect(Boolean(ambiguous.isError) && /more than once/.test(text(ambiguous)), "edit: ambiguous text is refused, nothing applied", text(ambiguous));

  // Write
  const wrote = await call("garden_demo_write", {
    demoId,
    files: [
      { path: "js/app.js", content: "document.title = 'smoke app';\n" },
      { path: "data/plans.json", content: '{"plans":["basic","pro"]}\n' },
      { path: "../escape.js", content: "x" },
      { path: "index.html", content: "<p>overwrite without stamp</p>" },
    ],
  });
  const results = (sc(wrote).results as Array<{ path: string; action: string; reason?: string }>) ?? [];
  const byPath = (p: string) => results.find((r) => r.path === p || r.path.endsWith(p));
  expect(byPath("js/app.js")?.action === "created" && byPath("data/plans.json")?.action === "created", "write: new files in new folders", results);
  expect(results.some((r) => r.action === "refused" && /\.\./.test(r.reason ?? "")), "write: path traversal refused", results);
  expect(byPath("index.html")?.action === "refused" && /expectUpdatedAt/.test(byPath("index.html")?.reason ?? ""), "write: replacing without a stamp refused", results);

  // Search
  const found = await call("garden_demo_search", { demoId, query: "smoke app" });
  expect(((sc(found).matches as Array<{ path: string }>) ?? []).some((m) => m.path === "js/app.js"), "search: finds text across files", text(found));

  // Render: the AI sees errors it introduced, then a clean page
  await call("garden_demo_write", {
    demoId,
    files: [{ path: "broken.html", content: '<!doctype html><html><head><title>Broken</title><link rel="stylesheet" href="missing.css"></head><body><h1>Broken</h1><script>throw new Error("smoke boom")</script></body></html>' }],
  });
  const broken = await call("garden_demo_render", { demoId, path: "broken.html", width: "phone" });
  const brokenSc = sc(broken) as { consoleErrors?: string[]; failedRequests?: Array<{ url: string; status?: number }>; viewport?: { width: number } };
  expect(!broken.isError && (broken.content ?? []).some((c) => c.type === "image" && (c.data?.length ?? 0) > 1000), "render: returns a screenshot", text(broken));
  expect((brokenSc.consoleErrors ?? []).some((e) => /smoke boom/.test(e)), "render: reports the uncaught error", brokenSc.consoleErrors);
  // Chrome blocks a 404 HTML page served as CSS (nosniff), so it may report the abort rather than the status.
  expect((brokenSc.failedRequests ?? []).some((r) => /missing\.css/.test(r.url)), "render: reports the missing stylesheet", brokenSc.failedRequests);
  expect(brokenSc.viewport?.width === 390, "render: phone width", brokenSc.viewport);
  expect(!/draft-[a-z2-7]{26}/.test(JSON.stringify(broken)), "render: the draft address (a credential) never appears in the result");
  const checked = await call("garden_demo_check", { demoId });
  const checkIssues = (sc(checked).issues as Array<{ path: string; message: string }>) ?? [];
  expect(!checked.isError && checkIssues.some((i) => i.path === "broken.html" && /missing\.css/.test(i.message)), "check: finds the missing stylesheet without a browser", checkIssues);
  const clean = await call("garden_demo_render", { demoId, path: "index.html" });
  const cleanSc = sc(clean) as { consoleErrors?: string[]; failedRequests?: unknown[]; title?: string };
  expect(!clean.isError && (cleanSc.consoleErrors ?? []).length === 0 && (cleanSc.failedRequests ?? []).length === 0, "render: a clean page reports no problems", cleanSc);
  await call("garden_demo_delete", { demoId, paths: ["broken.html"] });

  // Publish: a leaked key blocks it
  await call("garden_demo_write", { demoId, files: [{ path: "keys.js", content: `const k = "sk_live_${"a1".repeat(12)}";\n` }] });
  const blocked = await call("garden_demo_publish", { demoId, action: "publish" });
  expect(Boolean(blocked.isError) && /API key|Stripe secret key/.test(text(blocked)), "publish: a leaked key blocks it", text(blocked));
  const removed = await call("garden_demo_delete", { demoId, paths: ["keys.js"] });
  expect(/moved to the trash/.test(text(removed)), "delete: file moved to the trash", text(removed));
  const published = await call("garden_demo_publish", { demoId, action: "publish" });
  const liveUrl = sc(published).url as string;
  expect(!published.isError && sc(published).published === true && Boolean(liveUrl), "publish: live with an address", text(published));
  if (liveUrl) {
    const live = new URL(liveUrl);
    // fetch() drops a custom Host header (forbidden header), so ask through node:http.
    const server = new URL(url);
    const page = await new Promise<string>((resolve) => {
      const req = http.request({ host: server.hostname, port: server.port, path: "/", headers: { host: live.host } }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve(body));
      });
      req.on("error", () => resolve(""));
      req.end();
    });
    expect(page.includes("<h1>Edited by MCP</h1>"), "publish: the address serves the edited page", page.slice(0, 160));
  }
  const extended = await call("garden_demo_publish", { demoId, action: "extend", days: 5 });
  expect(!extended.isError && Boolean(sc(extended).expiresAt), "publish: extend sets a later expiry", text(extended));
  const unpublished = await call("garden_demo_publish", { demoId, action: "unpublish" });
  expect(!unpublished.isError && /Unpublished/.test(text(unpublished)), "publish: unpublish", text(unpublished));

  // garden_read points at the tools
  const generic = (await client.callTool({ name: "garden_read", arguments: { id: demoId } })) as Result;
  expect(/A Live Demo/.test(text(generic)) && /garden_demo_edit/.test(text(generic)), "garden_read: a demo points at the demo tools", text(generic).slice(0, 300));

  await client.close();

  // The grant
  if (tokenNoDemos) {
    const narrow = await connect(tokenNoDemos);
    const denied = (await narrow.callTool({ name: "garden_demo_write", arguments: { demoId, files: [{ path: "x.js", content: "1" }] } })) as Result;
    expect(Boolean(denied.isError) && sc(denied).missingCapability === "garden:demos", "grant: writing needs garden:demos", text(denied));
    const allowed = (await narrow.callTool({ name: "garden_demo_files", arguments: { demoId } })) as Result;
    expect(!allowed.isError, "grant: reading needs nothing extra", text(allowed));
    await narrow.close();
  }

  console.log(`\n${passes}/${passes + failures} passed${failures ? ` — ${failures} FAILED` : ""}`);
  process.exit(failures ? 1 : 0);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
