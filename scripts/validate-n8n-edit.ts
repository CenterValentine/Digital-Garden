/**
 * Gate: MCP editing of n8n Flows (N8N-FOR-USERS-PLAN §0 step 6).
 *
 * Pins, without n8n or a database:
 *   A. THE ENGINE (edit-ops.ts) — every op, all-or-nothing, the version hash,
 *      the garden wiring an edit can't break, the PUT allowlist, run summaries
 *      that never carry node output.
 *   B. THE SEAMS (source) — flows are read with the owner's own key
 *      (n8nAuthFor) and only native flows are edited; an edit re-reads n8n
 *      before saving and stamps the viewer's reload notice; the MCP tools reach
 *      n8n only through flow-edit.ts; the viewer polls through the scheduler.
 *
 * Usage: pnpm n8n:edit:check
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  applyN8nEdits,
  describeChanges,
  editableFrom,
  fromFlatOp,
  outlineWorkflow,
  summarizeExecution,
  toPutBody,
  workflowVersion,
  type N8nEditableWorkflow,
  type N8nEditOp,
} from "../extensions/workflows/server/engines/n8n/edit-ops";
import { isN8nOffline, isN8nOfflineStatus, N8nRequestError, N8nUnavailableError } from "../extensions/workflows/server/engines/n8n/client";

let failures = 0;
let checks = 0;
function check(ok: boolean, message: string): void {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.error(`✗ ${message}`);
}
function src(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

// ── fixture: the garden's starter flow shape ────────────────────────────────

const PATH = "3f1c9a52-0000-4000-8000-000000000001";
const CRED = "cred-17";
function starter(): N8nEditableWorkflow {
  return {
    name: "Inbox digest",
    nodes: [
      { id: "a", name: "DG Trigger", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 300], parameters: { path: PATH, httpMethod: "POST" }, webhookId: PATH },
      { id: "b", name: "Fetch", type: "n8n-nodes-base.httpRequest", typeVersion: 4, position: [220, 300], parameters: { url: "https://example.com", method: "GET" } },
      { id: "c", name: "DG Finish", type: "n8n-nodes-base.httpRequest", typeVersion: 4, position: [440, 300], parameters: { url: "={{ $('DG Trigger').item.json.callback }}", body: "={{ $node[\"Fetch\"].json }}" }, credentials: { httpHeaderAuth: { id: CRED, name: "DG Callback" } } },
    ],
    connections: {
      "DG Trigger": { main: [[{ node: "Fetch", type: "main", index: 0 }]] },
      Fetch: { main: [[{ node: "DG Finish", type: "main", index: 0 }]] },
    },
    settings: { executionOrder: "v1", errorWorkflow: "err-1" },
  };
}
const WIRING = { webhookPath: PATH, credentialId: CRED };
const run = (ops: N8nEditOp[], wf = starter()) => applyN8nEdits(wf, ops, WIRING);
const node = (wf: N8nEditableWorkflow, name: string) => wf.nodes.find((n) => n.name === name);

// ── A. version ─────────────────────────────────────────────────────────────

{
  const a = starter();
  const reordered: N8nEditableWorkflow = { settings: { errorWorkflow: "err-1", executionOrder: "v1" }, connections: a.connections, nodes: a.nodes, name: a.name };
  check(workflowVersion(a) === workflowVersion(reordered), "version: key order doesn't change it");
  check(/^[0-9a-f]{16}$/.test(workflowVersion(a)), "version: 16 hex");
  check(workflowVersion(a) !== workflowVersion({ ...a, name: "Other" }), "version: a rename changes it (n8n's versionId wouldn't)");
  check(workflowVersion(a) !== workflowVersion({ ...a, settings: { ...a.settings, timezone: "UTC" } }), "version: a settings change changes it");
  const raw = { ...a, id: "w1", active: true, updatedAt: "x", activeVersion: { nodes: [] }, shared: [] } as unknown as Record<string, unknown>;
  check(workflowVersion(editableFrom(raw)) === workflowVersion(a), "version: read-only fields from n8n's GET don't count");
}

// ── A. ops ─────────────────────────────────────────────────────────────────

{
  const r = run([{ op: "add_node", node: { name: "Slack", type: "n8n-nodes-base.slack" } }]);
  const n = r.workflow && node(r.workflow, "Slack");
  check(!r.error && !!n, "add_node: adds");
  check(typeof n?.id === "string" && Array.isArray(n?.position) && (n?.position as number[])[0] === 660, "add_node: id and position (right of the flow) filled in");
  check(!!run([{ op: "add_node", node: { name: "Fetch", type: "x" } }]).error, "add_node: refuses a duplicate name");
  const hook = run([{ op: "add_node", node: { name: "Hook 2", type: "n8n-nodes-base.webhook", parameters: { path: "p2" } } }]);
  check(typeof node(hook.workflow, "Hook 2")?.webhookId === "string", "add_node: a webhook node gets a webhookId");
}
{
  const r = run([{ op: "update_node", name: "Fetch", parameters: { url: "https://x.test", method: null } }]);
  const p = node(r.workflow, "Fetch")?.parameters as Record<string, unknown>;
  check(p?.url === "https://x.test" && !("method" in p), "update_node: merges parameters; null removes a key");
  const rp = run([{ op: "update_node", name: "Fetch", parameters: { url: "u" }, replaceParameters: true }]);
  check(Object.keys(node(rp.workflow, "Fetch")?.parameters as object).join() === "url", "update_node: replaceParameters replaces");
  check(!!run([{ op: "update_node", name: "Fetch", set: { name: "X" } }]).error, "update_node: refuses a rename through set");
  check(!!run([{ op: "update_node", name: "DG Trigger", set: { webhookId: "z" } }]).error, "update_node: refuses changing webhookId");
  const d = run([{ op: "update_node", name: "Fetch", set: { disabled: true, notes: "hi" } }]);
  check(node(d.workflow, "Fetch")?.disabled === true, "update_node: sets other fields");
  check(!!run([{ op: "update_node", name: "Nope" }]).error, "update_node: refuses an unknown node");
}
{
  const r = run([{ op: "rename_node", name: "Fetch", to: "Get page" }]);
  const wf = r.workflow;
  check(!r.error && !!node(wf, "Get page") && !node(wf, "Fetch"), "rename_node: renames");
  check(!!wf.connections["Get page"] && !wf.connections.Fetch, "rename_node: moves its outgoing wires");
  check(wf.connections["DG Trigger"].main[0]?.[0]?.node === "Get page", "rename_node: retargets incoming wires");
  check((node(wf, "DG Finish")?.parameters as Record<string, unknown>).body === "={{ $node[\"Get page\"].json }}", "rename_node: rewrites $node[\"…\"] expressions");
  const t = run([{ op: "rename_node", name: "DG Trigger", to: "Start" }]);
  check(!t.error && String((node(t.workflow, "DG Finish")?.parameters as Record<string, unknown>).url).includes("$('Start')"), "rename_node: rewrites $('…') expressions, and the garden trigger may be renamed");
  check(!!run([{ op: "rename_node", name: "Fetch", to: "DG Finish" }]).error, "rename_node: refuses a name in use");
}
{
  const r = run([{ op: "remove_node", name: "Fetch" }]);
  check(!r.error && !node(r.workflow, "Fetch") && !r.workflow.connections.Fetch, "remove_node: removes it and its outgoing wires");
  check((r.workflow.connections["DG Trigger"].main[0] ?? []).length === 0, "remove_node: removes wires into it");
  check(!!run([{ op: "remove_node", name: "DG Trigger" }]).error, "remove_node: refuses removing the garden's webhook trigger");
  const fin = run([{ op: "remove_node", name: "DG Finish" }]);
  check(!fin.error && fin.warnings.some((w) => /report back/.test(w)), "remove_node: dropping the last callback step warns, doesn't refuse");
}
{
  const c = run([{ op: "connect", from: "Fetch", to: "DG Trigger", output: 2 }]);
  check(!c.error && c.workflow.connections.Fetch.main.length === 3 && c.workflow.connections.Fetch.main[2]?.[0]?.node === "DG Trigger", "connect: pads outputs up to the index");
  const twice = run([{ op: "connect", from: "DG Trigger", to: "Fetch" }]);
  check(twice.workflow.connections["DG Trigger"].main[0]?.length === 1, "connect: idempotent");
  check(!!run([{ op: "connect", from: "Fetch", to: "Ghost" }]).error, "connect: refuses an unknown node");
  const d = run([{ op: "disconnect", from: "Fetch", to: "DG Finish" }]);
  check(d.workflow.connections.Fetch.main[0]?.length === 0, "disconnect: removes the wire");
  check(run([{ op: "disconnect", from: "Fetch", to: "DG Trigger" }]).warnings.length === 1, "disconnect: a missing wire warns");
}
{
  check(run([{ op: "set_name", name: "  Digest  " }]).workflow.name === "Digest", "set_name: trims and sets");
  const s = run([{ op: "set_settings", settings: { timezone: "Europe/London", executionOrder: null } }]);
  check(s.workflow.settings.timezone === "Europe/London" && !("executionOrder" in s.workflow.settings), "set_settings: sets; null removes");
  for (const k of ["errorWorkflow", "availableInMCP", "callerPolicy", "callerIds"]) {
    check(!!run([{ op: "set_settings", settings: { [k]: "x" } }]).error, `set_settings: refuses garden/user-owned "${k}"`);
  }
  check(!!run([{ op: "set_settings", settings: { binaryMode: "x" } }]).error, "set_settings: refuses keys n8n's API rejects");
}
{
  const next = starter();
  next.nodes = next.nodes.map((n) => {
    const { id: _id, webhookId: _w, ...rest } = n;
    return rest as typeof n;
  });
  const r = run([{ op: "replace", workflow: { nodes: next.nodes, connections: next.connections, settings: { timezone: "UTC", errorWorkflow: "evil" } } }]);
  check(!r.error && r.workflow.settings.errorWorkflow === "err-1" && r.workflow.settings.timezone === "UTC", "replace: garden-owned settings survive a rewrite");
  check(node(r.workflow, "DG Trigger")?.webhookId === PATH && node(r.workflow, "Fetch")?.id === "b", "replace: kept nodes keep id and webhookId");
  const noHook = starter();
  noHook.nodes = noHook.nodes.filter((n) => n.name !== "DG Trigger");
  delete noHook.connections["DG Trigger"];
  check(!!run([{ op: "replace", workflow: { nodes: noHook.nodes, connections: noHook.connections } }]).error, "replace: still can't drop the garden trigger");
}

// ── A. validation and all-or-nothing ───────────────────────────────────────

{
  check(!!run([{ op: "update_node", name: "DG Trigger", parameters: { path: "elsewhere" } }]).error, "validate: changing the garden trigger's path refuses");
  check(!!run([{ op: "update_node", name: "DG Trigger", set: { disabled: true } }]).error, "validate: disabling the garden trigger refuses");
  const dup = run([{ op: "replace", workflow: { nodes: [...starter().nodes, { name: "Fetch", type: "x" }], connections: {} } }]);
  check(!!dup.error, "validate: duplicate names refuse");
  const dangling = run([{ op: "replace", workflow: { nodes: starter().nodes, connections: { Fetch: { main: [[{ node: "Ghost", type: "main", index: 0 }]] } } } }]);
  check(!!dangling.error, "validate: wires to unknown nodes refuse");

  const before = starter();
  const r = applyN8nEdits(before, [{ op: "set_name", name: "Changed" }, { op: "remove_node", name: "Nope" }], WIRING);
  check(!!r.error && /Op 2/.test(r.error) && /Nothing was saved/.test(r.error), "all-or-nothing: names the failing op");
  check(r.workflow === before && before.name === "Inbox digest", "all-or-nothing: the input is untouched and returned as-is");
}

// ── A. PUT body, reading aids, flat ops, runs ──────────────────────────────

{
  const wf = starter();
  (wf.nodes[0] as Record<string, unknown>).createdAt = "x";
  (wf.nodes[0] as Record<string, unknown>).extra = 1;
  wf.settings.binaryMode = "separate";
  const body = toPutBody(wf);
  check(!("createdAt" in body.nodes[0]) && !("extra" in body.nodes[0]) && "webhookId" in body.nodes[0], "put body: only n8n's node keys");
  check(!("binaryMode" in body.settings) && body.settings.errorWorkflow === "err-1", "put body: only n8n's settings keys");

  const outline = outlineWorkflow(starter());
  check(/DG Trigger — n8n-nodes-base\.webhook v2/.test(outline) && /DG Trigger → Fetch/.test(outline), "outline: nodes and wires");
  const changes = describeChanges(starter(), run([{ op: "rename_node", name: "Fetch", to: "Get" }]).workflow);
  check(changes.includes('added node "Get"') && changes.includes('removed node "Fetch"'), "changes: by node name");

  const flat = fromFlatOp({ op: "connect", from: "A", to: "B", output: 1, type: "" });
  check(flat.op === "connect" && flat.output === 1 && flat.type === undefined, "flat op: connect fields, empty type → default");
  const upd = fromFlatOp({ op: "update_node", name: "A", parameters: { x: 1 }, replaceParameters: "yes" });
  check(upd.op === "update_node" && upd.replaceParameters === false, "flat op: only boolean true replaces parameters");
}
{
  const sum = summarizeExecution({
    id: 42,
    status: "error",
    mode: "webhook",
    startedAt: "2026-12-13T10:00:00Z",
    data: {
      resultData: {
        lastNodeExecuted: "Fetch",
        error: { message: "Request failed", node: { name: "Fetch" } },
        runData: {
          Fetch: [{ error: { message: "Request failed", description: "404" }, data: { main: [[{ json: { secret: "PLANTED-CANARY" } }]] } }],
          Other: [{ error: { message: "Bad input" } }],
          Ok: [{ data: { main: [[{ json: { token: "PLANTED-CANARY" } }]] } }],
        },
      },
    },
  });
  check(sum.id === "42" && sum.status === "error" && sum.lastNode === "Fetch", "runs: status and last node");
  check(sum.errors.length === 2 && sum.errors.some((e) => e.includes('"Other": Bad input')), "runs: one line per distinct error");
  check(!JSON.stringify(sum).includes("PLANTED-CANARY"), "runs: node output never leaves");
}

// ── B. seams ───────────────────────────────────────────────────────────────

{
  const flow = src("extensions/workflows/server/engines/n8n/flow-edit.ts");
  const load = flow.slice(flow.indexOf("export async function loadN8nFlow"), flow.indexOf("export interface EditFlowValue"));
  check(/authFor\(ownerId\)/.test(load) && /n8nAuthFor\(ownerId\)/.test(flow), "seam: flows are read with the owner's own key (n8nAuthFor)");
  check(/ownerId,\s*deletedAt: null/.test(load), "seam: the content row is looked up by owner");
  const edit = flow.slice(flow.indexOf("export async function editN8nFlow"), flow.indexOf("function n8nMessage"));
  check(/mode !== "native"/.test(edit), "seam: only native flows are edited (compiled ones are regenerated on push)");
  check(/expectVersion !== flow\.version/.test(edit), "seam: expectVersion is compared before anything is applied");
  const reread = edit.indexOf("getN8nWorkflowRaw(flow.workflowId");
  const put = edit.indexOf("putN8nWorkflowRaw(");
  check(reread > 0 && put > reread, "seam: n8n is re-read right before the save");
  check(edit.indexOf("stampAgentEdit(") > put, "seam: a saved edit stamps the viewer's reload notice");
  check(/toPutBody\(/.test(edit), "seam: the save sends only n8n's allowlisted keys");

  const tools = src("lib/domain/mcp/tools/n8n.ts");
  check(!/engines\/n8n\/client/.test(tools), "seam: the MCP tools reach n8n only through flow-edit.ts");
  for (const fn of ["n8nRead", "n8nEdit", "n8nRuns"]) {
    const body = tools.slice(tools.indexOf(`export function ${fn}(`));
    check(/scope\.nodeInScope\(input\.flowId\)/.test(body.slice(0, 400)), `seam: ${fn} checks the token's reach first`);
  }
  check(/scope\.nodeInScope\(input\.parentId\)/.test(tools) && /contentType !== "folder"/.test(tools), "seam: create needs a folder in reach");

  const view = src("extensions/workflows/components/N8nFlowView.tsx");
  check(/registerPollingTask\(/.test(view) && !/setInterval\(/.test(view), "seam: the viewer polls through the scheduler only");
  check(/if \(!editorShowing\) return;/.test(view), "seam: the viewer polls only while the editor is on screen");
  check(/agent-edit\?contentId=/.test(view), "seam: the viewer asks the garden, not n8n");
}

// ── C. an offline workflow server (owner, 2026-12-13) ─────────────────────

{
  for (const st of [502, 503, 504, 520, 521, 522, 523, 524, 530]) check(isN8nOfflineStatus(st), `offline: ${st} means the server is unreachable`);
  for (const st of [200, 400, 401, 403, 404, 409, 500]) check(!isN8nOfflineStatus(st), `offline: ${st} is n8n answering, not offline`);
  check(isN8nOffline(new N8nUnavailableError("x", null)) && !isN8nOffline(new N8nRequestError("x", 404, "")) && !isN8nOffline(new Error("x")), "offline: only N8nUnavailableError counts");

  const client = src("extensions/workflows/server/engines/n8n/client.ts");
  const fetchFn = client.slice(client.indexOf("async function n8nFetch"), client.indexOf("function unwrap"));
  check(/throw new N8nUnavailableError\(`n8n request failed \(network\)/.test(fetchFn), "offline: a network failure or timeout in the API client is N8nUnavailableError");
  check(fetchFn.indexOf("isN8nOfflineStatus(response.status)") > 0 && fetchFn.indexOf("isN8nOfflineStatus(response.status)") < fetchFn.indexOf("if (!response.ok)"), "offline: gateway statuses are classified before the generic HTTP error");
  const http = src("extensions/workflows/server/n8n-access/n8n-http.ts");
  check(/throw new N8nUnavailableError\(`n8n request failed \(network\)/.test(http) && /isN8nOfflineStatus\(response\.status\)/.test(http), "offline: the session calls classify the same way");
  check(/if \(isN8nOffline\(error\)\) throw error;/.test(src("extensions/workflows/server/n8n-access/account.ts")), "offline: account setup doesn't hide an offline server behind setup_failed");
  const tools = src("lib/domain/mcp/tools/n8n.ts");
  const guard = tools.slice(tools.indexOf("async function guarded"), tools.indexOf("function wiringNote"));
  check(/isN8nOffline\(error\)\) return refuse\(N8N_OFFLINE_MESSAGE/.test(guard), "offline: every MCP n8n tool answers with the offline message");
  check(guard.indexOf("isN8nOffline") < guard.indexOf("internalError"), "offline: before falling back to an internal error");
  const offlineMsg = /N8N_OFFLINE_MESSAGE =\s*"([^"]*)"/.exec(tools)?.[1] ?? "";
  check(/contact garden support/.test(offlineMsg), "offline: the message points the user at garden support");
  check(!/offline|home server|turn|switched|power|server/i.test(offlineMsg), "offline: the message doesn't reveal that a server is off (owner: keep it generic)");
  for (const route of ["app/api/workflows/n8n/ticket/route.ts", "app/api/workflows/n8n/create/route.ts"]) {
    const r = src(route);
    check(/isN8nOffline\(error\)/.test(r) && /N8N_UNAVAILABLE/.test(r) && !/offline right now|turn it on/.test(r), `offline: ${route} answers 503 with the generic message`);
  }
  const native = src("extensions/workflows/server/engines/n8n/native.ts");
  check(native.indexOf("await pingN8n(auth)") > 0 && native.indexOf("await pingN8n(auth)") < native.indexOf("createServiceTokenRecord("), "offline: create checks the server before minting a callback token");
}

if (failures > 0) {
  console.error(`\nn8n:edit:check — ${failures} of ${checks} checks failed.`);
  process.exit(1);
}
console.log(`n8n:edit:check — ${checks} checks passed.`);
