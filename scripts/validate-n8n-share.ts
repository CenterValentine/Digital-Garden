/**
 * Gate: sharing n8n Flows (N8N-FOR-USERS-PLAN §0 D12).
 *
 * Pins, without n8n or a database:
 *   A. THE PROJECTION (n8n-share/projection.ts) — fixture workflows carry a
 *      planted canary (`CNRY…`) in every leak spot D12 names and more. At BOTH
 *      levels, none may survive anywhere in the output. Listed safe content
 *      MUST survive, so a projection that returns nothing fails too.
 *   B. THE SEAMS (source) — shares store only the projection's output, a
 *      share is created only when the fresh projection matches what the owner
 *      reviewed, recipients are connected members, revoked or disconnected
 *      shares read as "not found", views are logged, the run stub answers 501,
 *      and nothing on the share path reads n8n except through the owner's
 *      own loadN8nFlow.
 *
 * Mutation-tested (24/25 deliberate breakages fail this gate). The one that
 * doesn't: removing the own-host rule inside cleanUrl, because the prose
 * own-host rule (which takes the path and query with the host) catches the
 * same addresses: two independent layers on one leak, by design.
 *
 * Usage: pnpm n8n:share:check
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  outlineSharedFlow,
  projectWorkflowForSharing,
  shareProjectionHash,
  type ProjectionContext,
  type SharedFlowProjection,
  type ShareLevel,
} from "../extensions/workflows/server/n8n-share/projection";

let failures = 0;
let checks = 0;
function check(ok: boolean, message: string): void {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.error(`✗ ${message}`);
}

// ── A. fixtures ──────────────────────────────────────────────────────────────

const NODE_UUIDS = [
  "c0ffee00-1111-4222-8333-444455556666",
  "c0ffee01-1111-4222-8333-444455556666",
  "c0ffee02-1111-4222-8333-444455556666",
  "c0ffee03-1111-4222-8333-444455556666",
  "c0ffee04-1111-4222-8333-444455556666",
  "c0ffee05-1111-4222-8333-444455556666",
  "c0ffee06-1111-4222-8333-444455556666",
  "c0ffee07-1111-4222-8333-444455556666",
];
const ASSIGNMENT_UUID = "dead0000-aaaa-4bbb-8ccc-ddddeeeeffff";
const BASIC_B64 = "Q05SWUJBU0lDMzY6eA=="; // base64("CNRYBASIC36:x")

const GARDEN_CTX: ProjectionContext = {
  webhookPath: "dg-run-CNRYTRIGGER01",
  credentialId: "CNRYCREDID03",
  ownHosts: ["n8n.internal-example.test"],
};

/** A garden-wired native flow with a canary in every spot. */
const gardenFlow: Record<string, unknown> = {
  id: "CNRYWFID31",
  versionId: "CNRYVERSION32",
  name: "Orders for ops+CNRYWFNAME44@example.com",
  active: true,
  tags: [{ id: "x", name: "CNRYTAG33" }],
  shared: [{ role: "workflow:owner", project: { name: "David <CNRYOWNER34@example.com>" } }],
  settings: { errorWorkflow: "CNRYERRWF35", executionOrder: "v1" },
  pinData: { Webhook: [{ json: { email: "a@b.co", secret: "CNRYPIN12" } }] },
  staticData: { lastId: "CNRYSTATIC13" },
  meta: { instanceId: "CNRYMETA14", templateCredsSetupCompleted: true },
  nodes: [
    {
      id: NODE_UUIDS[0],
      name: "Webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [0, 0],
      webhookId: "CNRYWEBHOOKID02",
      parameters: { httpMethod: "POST", path: "dg-run-CNRYTRIGGER01", responseMode: "onReceived" },
    },
    {
      id: NODE_UUIDS[1],
      name: "Fetch orders",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [220, 0],
      notes: "token=CNRYNOTES19 — ask ops+CNRYEMAIL20@example.com",
      credentials: { httpHeaderAuth: { id: "CNRYCREDID03x", name: "Stripe live CNRYCREDNAME04" } },
      parameters: {
        method: "POST",
        url: "https://api.example.com/v1/orders?api_key=CNRYQUERY07&limit=10",
        authentication: "genericCredentialType",
        sendHeaders: true,
        headerParameters: {
          parameters: [
            { name: "Authorization", value: "Bearer CNRYHEADER05abc" },
            { name: "X-API-Key", value: "CNRYHEADER06" },
            { name: "Content-Type", value: "application/json" },
            { name: "Authorization", value: `Basic ${BASIC_B64}` },
          ],
        },
        queryParameters: { parameters: [{ name: "access_token", value: "CNRYQUERY08" }] },
        sendBody: true,
        jsonBody: '{"amount": 5, "password": "CNRYJSON26"}',
        body: "token=CNRYFORM27&x=1",
        options: { password: "CNRYPARAMPW39", timeout: 10000 },
        apiKey: "CNRYAPIKEY40",
        auth: { user: "bob", pass: "CNRYNESTED41" },
        CNRYKEYTOKEN51abcd1234: true,
      },
    },
    {
      id: NODE_UUIDS[2],
      name: "Call API sk_live_CNRYNAME43abc",
      type: "n8n-nodes-base.set",
      typeVersion: 3.4,
      position: [440, 0],
      parameters: {
        assignments: {
          assignments: [
            { id: ASSIGNMENT_UUID, name: "reportName", value: "daily-report", type: "string" },
            { id: "x1", name: "stripeSecret", value: "CNRYASSIGN57", type: "string" },
            { id: "x2", name: "envA", value: "={{ $env.CNRYENV15 }}", type: "string" },
            { id: "x3", name: "envB", value: "={{ $env['CNRYENV16'] }}", type: "string" },
            { id: "x4", name: "envC", value: "={{ process.env.CNRYENV17 }}", type: "string" },
            { id: "x5", name: "vars", value: "={{ $vars.CNRYVARS48 }} {{ $secrets.vault.CNRYSECRETS49 }}", type: "string" },
            { id: "x6", name: "jwt", value: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJDTlJZSldUMjQifQ.CNRYJWT24sig", type: "string" },
            { id: "x7", name: "stripe", value: "sk_live_CNRYSTRIPE25xyz", type: "string" },
            { id: "x8", name: "aws", value: "AKIACNRYAWS29ABCD", type: "string" },
            { id: "x9", name: "pem", value: "-----BEGIN PRIVATE KEY-----\nCNRYPEM30\n-----END PRIVATE KEY-----", type: "string" },
            { id: "y1", name: "random", value: "CNRY42x7Q9z3K8m2P5w1", type: "string" },
            { id: "y2", name: "botAuth", value: "Bot CNRYBOT56abc", type: "string" },
          ],
        },
      },
    },
    {
      id: NODE_UUIDS[3],
      name: "Transform",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [660, 0],
      parameters: {
        jsCode: "const key = 'CNRYCODE11';\nreturn items;",
        pythonCode: "KEY = 'CNRYCODE11b'",
      },
    },
    {
      id: NODE_UUIDS[4],
      name: "Notify",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [880, 0],
      parameters: {
        url: "https://hooks.slack.com/services/T0000/B0000/CNRYSLACK28abcdef1234",
        other: [
          "https://bob:CNRYURLPASS09@db.example.com/report",
          "ftp://CNRYURLUSER10:x@files.example.com/",
          "https://n8n.thinketh.is/webhook/CNRYOWN21",
          "http://192.168.0.10:5678/rest/CNRYIP23",
          "http://localhost:5678/CNRYLOCAL52",
          "homeserver:5678/CNRYHOME53",
          "n8n.davidvalentine.org/webhook/CNRYOWNBARE54",
          "https://app.example.com/cb#access_token=CNRYFRAG55&x=1",
          "https://discord.com/api/webhooks/123456789012345678/CNRYDISCORD37abcdEFGH1234",
          "https://api.telegram.org/bot123456:CNRYTG38-abc/sendMessage",
          "https://n8n.internal-example.test/api/CNRYEXTRAHOST58",
          "https://legacy.notetrellis.com/x/CNRYLEGACY59",
          "ssh to 10.0.0.12/CNRYBAREIP65 first",
          "https://hooks.example.com/t/CNRYSEG66abc1234/x",
          "see https://n8n.thinketh.is?q=CNRYOWNQ67",
          "ref 12345678-1234-4234-8234-123456789012",
        ],
      },
    },
    {
      id: NODE_UUIDS[5],
      name: "Report to garden",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [1100, 0],
      credentials: { httpHeaderAuth: { id: "CNRYCREDID03", name: "Garden callback CNRYCREDNAME60" } },
      parameters: { method: "POST", url: "https://thinketh.is/api/workflows/callback/CNRYCALLBACK61" },
    },
    {
      id: NODE_UUIDS[6],
      name: "Sticky Note",
      type: "n8n-nodes-base.stickyNote",
      typeVersion: 1,
      position: [0, -200],
      parameters: {
        content: "This flow totals yesterday's orders.\nLogin: admin / password: CNRYSTICKY18",
        width: 300,
        height: 160,
        color: 4,
      },
    },
    {
      id: NODE_UUIDS[7],
      name: "Run a script",
      type: "n8n-nodes-base.executeCommand",
      typeVersion: 1,
      position: [1320, 0],
      parameters: { command: "curl -H 'X: CNRYCMD50' https://example.com" },
    },
  ],
  connections: {
    Webhook: { main: [[{ node: "Fetch orders", type: "main", index: 0 }]] },
    "Fetch orders": { main: [[{ node: "Call API sk_live_CNRYNAME43abc", type: "main", index: 0 }]] },
    "Call API sk_live_CNRYNAME43abc": { main: [[{ node: "Transform", type: "main", index: 0 }]] },
    Transform: { main: [[{ node: "Notify", type: "main", index: 0 }, { node: "Report to garden", type: "main", index: 0 }]] },
    Ghost: { main: [[{ node: "Notify", type: "main", index: 0 }]] },
  },
};

/** A plain n8n flow (not garden-wired): its own trigger addresses, no context. */
const plainFlow: Record<string, unknown> = {
  name: "Plain",
  nodes: [
    { id: "p1", name: "Hook", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 0], webhookId: "CNRYPLAINWH62", parameters: { path: "CNRYPLAINPATH47" } },
    { id: "p2", name: "Form", type: "n8n-nodes-base.formTrigger", typeVersion: 2, position: [0, 200], parameters: { path: "CNRYFORMPATH46", formTitle: "Signup" } },
    { id: "p3", name: "Wait", type: "n8n-nodes-base.wait", typeVersion: 1, position: [220, 0], parameters: { resume: "webhook", webhookSuffix: "CNRYSUFFIX45" } },
  ],
  connections: { Hook: { main: [[{ node: "Wait", type: "main", index: 0 }]] } },
};

const CANARY_RE = /CNRY[A-Za-z0-9]*/g;
function canariesIn(source: unknown): Set<string> {
  return new Set(JSON.stringify(source).match(CANARY_RE) ?? []);
}
const EXTRA_SECRETS = [...NODE_UUIDS, ASSIGNMENT_UUID, BASIC_B64, "12345678-1234-4234-8234-123456789012"];

function leaks(p: SharedFlowProjection): string[] {
  const out = JSON.stringify(p);
  const found = new Set(out.match(CANARY_RE) ?? []);
  for (const s of EXTRA_SECRETS) if (out.includes(s)) found.add(s);
  return [...found];
}

const levels: ShareLevel[] = ["structure", "settings"];
check(canariesIn(gardenFlow).size >= 55, `the garden fixture plants ≥55 canaries (has ${canariesIn(gardenFlow).size})`);

for (const level of levels) {
  for (const [label, flow, ctx] of [
    ["garden", gardenFlow, GARDEN_CTX],
    ["plain", plainFlow, {}],
  ] as const) {
    const p = projectWorkflowForSharing(flow, level, ctx);
    const leaked = leaks(p);
    check(leaked.length === 0, `${label}/${level}: nothing planted survives (leaked: ${leaked.join(", ")})`);
    const json = JSON.stringify(p);
    for (const key of ["pinData", "staticData", "meta", "webhookId", "credentials", "versionId", "tags", "shared", "settings\":{"]) {
      check(!json.includes(`"${key}`), `${label}/${level}: output has no "${key}" field`);
    }
    check(!leaks({ ...p, name: outlineSharedFlow(p) }).length, `${label}/${level}: the outline leaks nothing`);
  }
}

// What MUST survive.
const structure = projectWorkflowForSharing(gardenFlow, "structure", GARDEN_CTX);
const settings = projectWorkflowForSharing(gardenFlow, "settings", GARDEN_CTX);
const byName = (p: SharedFlowProjection, name: string) => p.nodes.find((n) => n.name === name);

check(structure.format === "n8n-share@1" && structure.level === "structure", "structure: format and level");
check(structure.nodes.length === 8, `structure: all 8 nodes kept (got ${structure.nodes.length})`);
check(structure.nodes.every((n) => n.parameters === null && n.notes === null), "structure: no parameters or node notes at all");
check(structure.edges.length === 5, `structure: 5 real edges, the dangling "Ghost" one dropped (got ${structure.edges.length})`);
check(structure.nodes.every((n) => /^n\d+$/.test(n.id)), "structure: node ids are opaque n1, n2…");
check(byName(structure, "Fetch orders")?.credentialTypes.join() === "httpHeaderAuth", "structure: credentials shown by type only");
check(byName(structure, "Fetch orders")?.type === "n8n-nodes-base.httpRequest", "structure: node types kept");
check(byName(structure, "Webhook")?.gardenRole === "trigger", "structure: the garden's Run trigger is marked");
check(byName(structure, "Report to garden")?.gardenRole === "callback", "structure: the garden callback step is marked");
check(byName(structure, "Webhook")?.kind === "trigger" && byName(structure, "Fetch orders")?.kind === "step", "structure: trigger vs step");
check(JSON.stringify(byName(structure, "Fetch orders")?.position) === "[220,0]", "structure: layout kept");
const sticky = structure.nodes.find((n) => n.kind === "note");
check(Boolean(sticky?.note?.content.includes("This flow totals yesterday's orders.")), "structure: sticky note text kept");
check(sticky?.note?.width === 300 && sticky?.note?.color === 4, "structure: sticky note size and colour kept");
check(structure.name.startsWith("Orders for"), "structure: the flow's name kept (its email hidden)");
check(structure.nodes.some((n) => n.name.startsWith("Call API")), "structure: a node name keeps its harmless part");
check(structure.hiddenCount > 0, "structure: hidden values are counted for the review");

const fetch = byName(settings, "Fetch orders")?.parameters ?? {};
const fetchJson = JSON.stringify(fetch);
check(fetch.method === "POST", "settings: harmless parameters kept (method)");
check(typeof fetch.url === "string" && (fetch.url as string).startsWith("https://api.example.com/v1/orders?"), "settings: a URL keeps scheme, host and path");
check(fetchJson.includes("limit=10"), "settings: harmless query values kept");
check(fetchJson.includes("Content-Type") && fetchJson.includes("application/json"), "settings: harmless header kept");
check((fetch.options as Record<string, unknown>)?.timeout === 10000, "settings: numbers kept");
check(fetch.sendHeaders === true, "settings: booleans kept");
check(JSON.stringify(byName(settings, "Webhook")?.parameters).includes("‹trigger address›"), "settings: the trigger path is replaced, not dropped");
const setJson = JSON.stringify(settings.nodes.find((n) => n.name.startsWith("Call API"))?.parameters);
check(setJson.includes("daily-report") && setJson.includes("reportName"), "settings: harmless Set values kept");
check(JSON.stringify(byName(settings, "Transform")?.parameters).includes("code not shared: 2 lines"), "settings: Code is withheld with its size");
check(JSON.stringify(byName(settings, "Notify")?.parameters).includes("‹garden address›"), "settings: own addresses become ‹garden address›");
check(JSON.stringify(byName(settings, "Notify")?.parameters).includes("‹private address›"), "settings: private-network addresses become ‹private address›");
check(Boolean(byName(settings, "Fetch orders")?.notes), "settings: node notes kept (cleaned)");

// Hash: stable, sensitive to content, insensitive to nothing else.
const again = projectWorkflowForSharing(gardenFlow, "settings", GARDEN_CTX);
check(shareProjectionHash(settings) === shareProjectionHash(again), "hash: the same flow hashes the same");
check(shareProjectionHash(settings) !== shareProjectionHash(structure), "hash: levels hash differently");
const renamed = projectWorkflowForSharing({ ...gardenFlow, name: "Other" }, "settings", GARDEN_CTX);
check(shareProjectionHash(settings) !== shareProjectionHash(renamed), "hash: a change to the flow changes the hash");

// Hostile shapes don't crash and don't pass through.
const hostile = projectWorkflowForSharing({ nodes: [null, 5, "x", { name: { evil: "CNRYOBJ63" }, type: "<script>", parameters: [] }], connections: "nope" }, "settings");
check(hostile.nodes.length === 1 && hostile.nodes[0].type === "unknown" && !leaks(hostile).length, "hostile input: bad nodes dropped, bad type named unknown");
const deep: Record<string, unknown> = {};
let cur = deep;
for (let i = 0; i < 40; i += 1) {
  const next: Record<string, unknown> = {};
  cur.child = next;
  cur = next;
}
cur.leaf = "CNRYDEEP64";
const deepP = projectWorkflowForSharing({ nodes: [{ name: "d", type: "n8n-nodes-base.set", parameters: deep }] }, "settings");
check(!leaks(deepP).length, "hostile input: values past the depth limit are hidden");

// ── B. seams (source) ────────────────────────────────────────────────────────

const ROOT = resolve(__dirname, "..");
function src(rel: string): string {
  try {
    return readFileSync(resolve(ROOT, rel), "utf8");
  } catch {
    check(false, `${rel} exists`);
    return "";
  }
}
function code(rel: string): string {
  return src(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const service = code("extensions/workflows/server/n8n-share/service.ts");
check(/projectWorkflowForSharing\(/.test(service), "service: builds snapshots with projectWorkflowForSharing");
check(/loadN8nFlow\(/.test(service), "service: reads the flow only through the owner's own loadN8nFlow");
check(!/getN8nWorkflowRaw|n8nAuthFor|engines\/n8n\/client/.test(service), "service: never calls n8n directly");
const snapshotWrites = service.match(/snapshot:\s*[^,\n}]+/g) ?? [];
check(snapshotWrites.length >= 2, "service: snapshot is written on create and wiped on revoke");
check(
  snapshotWrites.every((w) => /snapshot:\s*(projection|EMPTY_SNAPSHOT)\b/.test(w) || /snapshot:\s*true/.test(w)),
  `service: snapshot is only ever the projection or emptied (${snapshotWrites.join(" | ")})`,
);
check(/shareProjectionHash\(projection\)\s*!==\s*input\.reviewHash/.test(service), "service: a share needs the fresh projection to match the reviewed hash");
check(/areConnected\(/.test(service) && /isBlockedEitherWay\(/.test(service), "service: recipients must be connected and not blocked");
check(/MEMBER_ROLES/.test(service), "service: recipients must hold the member role or above");
check(/n8nFlowShareView\.create\(/.test(service), "service: a recipient's read logs a view");
function fnBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}(`);
  if (start < 0) return "";
  const next = source.indexOf("\nexport ", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}
for (const fn of ["readShare", "listReceivedShares"]) {
  const body = fnBody(service, fn);
  check(/revokedAt:\s*null/.test(body), `service ${fn}: revoked shares never read`);
  check(/content:\s*\{\s*deletedAt:\s*null\s*\}/.test(body), `service ${fn}: shares of deleted flows never read`);
  check(/pairAllowed\(/.test(body), `service ${fn}: the connection and role are re-checked on every read`);
}
check(/ownerId,\s*revokedAt:\s*null/.test(fnBody(service, "revokeShare")), "service revokeShare: only the owner revokes");

const routeDir = "app/api/workflows/n8n/shares";
for (const rel of [
  `${routeDir}/route.ts`,
  `${routeDir}/preview/route.ts`,
  `${routeDir}/received/route.ts`,
  `${routeDir}/recipients/route.ts`,
  `${routeDir}/[id]/route.ts`,
]) {
  const s = code(rel);
  check(/requireRole\("member"\)/.test(s), `${rel}: members only`);
  check(!/engines\/n8n\/client|getN8nWorkflowRaw|n8nAuthFor/.test(s), `${rel}: never reaches n8n directly`);
}
const runRoute = code(`${routeDir}/[id]/run/route.ts`);
check(/501/.test(runRoute) && !/n8n-share\/service|dispatch/.test(runRoute), "run stub (D13): answers 501 and runs nothing");

const mcp = code("lib/domain/mcp/tools/n8n.ts");
check(/readShare\([^)]*"mcp"\)/.test(mcp), "MCP: shared flows are read through readShare, logged as mcp");
check(/wholeGarden/.test(mcp), "MCP: only a whole-garden token reaches shared flows");

// ─────────────────────────────────────────────────────────────────────────────

if (failures > 0) {
  console.error(`\nn8n share gate: ${failures} of ${checks} checks failed.`);
  process.exit(1);
}
console.log(`n8n share gate: ${checks} checks passed.`);
