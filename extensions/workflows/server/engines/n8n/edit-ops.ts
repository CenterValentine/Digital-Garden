/**
 * Editing an n8n workflow by operations (MCP editing, N8N-FOR-USERS-PLAN §0
 * build step 6). PURE: no server imports, so `pnpm n8n:edit:check` loads it.
 *
 * Why operations and not "send the whole JSON back": a flow of 30 nodes is
 * thousands of tokens, and an agent that re-sends all of it to change one URL
 * also re-sends 29 nodes it may quietly mangle. Operations name what changes;
 * everything else is carried over byte for byte. `replace` exists for the
 * rare full rewrite.
 *
 * Why a version hash and not n8n's `versionId`: n8n 2.x changes `versionId`
 * only when nodes or connections change (a rename or a settings edit keeps
 * it), and the public API's PUT force-saves without any check. The hash covers
 * everything an edit can touch, so "expectVersion" means "exactly what I read".
 */

import { createHash, randomUUID } from "node:crypto";

// ── shapes ────────────────────────────────────────────────────────────────

/** One wire end. `type` is the connection type ("main", "ai_tool", …). */
export interface N8nWireTarget {
  node: string;
  type: string;
  index: number;
}

/** source node NAME → connection type → output index → targets (n8n's own shape). */
export type N8nWireMap = Record<string, Record<string, Array<N8nWireTarget[] | null>>>;

/** A node as n8n returns it. Only `name`/`type` are relied on; the rest is carried. */
export type N8nNodeJson = Record<string, unknown> & {
  name: string;
  type: string;
};

export interface N8nEditableWorkflow {
  name: string;
  nodes: N8nNodeJson[];
  connections: N8nWireMap;
  settings: Record<string, unknown>;
}

/** The garden wiring an edit must not break (from the flow's push metadata). */
export interface GardenWiring {
  /** The Webhook node path the garden's Run calls. */
  webhookPath?: string;
  /** The callback credential DG:* nodes use to report back. */
  credentialId?: string;
}

export type N8nEditOp =
  | { op: "add_node"; node: Partial<N8nNodeJson> & { name: string; type: string } }
  | {
      op: "update_node";
      name: string;
      /** Merged into the node's parameters key by key; `null` removes a key. */
      parameters?: Record<string, unknown>;
      /** Replace parameters wholesale instead of merging. */
      replaceParameters?: boolean;
      /** Other node fields to set (typeVersion, position, credentials, disabled, notes, onError, …). */
      set?: Record<string, unknown>;
    }
  | { op: "rename_node"; name: string; to: string }
  | { op: "remove_node"; name: string }
  | { op: "connect"; from: string; to: string; output?: number; input?: number; type?: string }
  | { op: "disconnect"; from: string; to: string; output?: number; input?: number; type?: string }
  | { op: "set_name"; name: string }
  | { op: "set_settings"; settings: Record<string, unknown> }
  | { op: "replace"; workflow: Partial<N8nEditableWorkflow> & { nodes: N8nNodeJson[]; connections: N8nWireMap } };

export interface N8nEditOutcome {
  /** Set when an op or the final validation refused; nothing should be saved. */
  error?: string;
  workflow: N8nEditableWorkflow;
  /** Non-fatal: things the agent should tell the user. */
  warnings: string[];
}

// ── n8n's public-API allowlists (openapi.yml, n8n 2.10.2) ───────────────────

/** `node` has additionalProperties: false — anything else makes the PUT a 400. */
export const N8N_NODE_KEYS = [
  "id", "name", "webhookId", "disabled", "notesInFlow", "notes", "type", "typeVersion",
  "executeOnce", "alwaysOutputData", "retryOnFail", "maxTries", "waitBetweenTries",
  "continueOnFail", "onError", "position", "parameters", "credentials",
] as const;

/** `workflowSettings` has additionalProperties: false as well. */
export const N8N_SETTINGS_KEYS = [
  "saveExecutionProgress", "saveManualExecutions", "saveDataErrorExecution",
  "saveDataSuccessExecution", "executionTimeout", "errorWorkflow", "timezone",
  "executionOrder", "callerPolicy", "callerIds", "timeSavedPerExecution", "availableInMCP",
] as const;

/**
 * Settings the garden owns: `errorWorkflow` is the DG Error Handler that
 * fails a run when the flow crashes; `availableInMCP`/`callerPolicy`/`callerIds`
 * widen who may start the flow, which is the user's call in n8n's own UI.
 */
export const PROTECTED_SETTINGS = new Set(["errorWorkflow", "availableInMCP", "callerPolicy", "callerIds"]);

const WEBHOOK_TYPE = "n8n-nodes-base.webhook";

// ── version ───────────────────────────────────────────────────────────────

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`)
    .join(",")}}`;
}

/** 16 hex of sha256 over everything an edit can change, key order ignored. */
export function workflowVersion(wf: N8nEditableWorkflow): string {
  const material = stable({ name: wf.name, nodes: wf.nodes, connections: wf.connections, settings: wf.settings });
  return createHash("sha256").update(material).digest("hex").slice(0, 16);
}

/** The editable slice of whatever n8n's GET returned. */
export function editableFrom(raw: Record<string, unknown>): N8nEditableWorkflow {
  return {
    name: typeof raw.name === "string" ? raw.name : "",
    nodes: Array.isArray(raw.nodes) ? (raw.nodes as N8nNodeJson[]) : [],
    connections: raw.connections && typeof raw.connections === "object" ? (raw.connections as N8nWireMap) : {},
    settings: raw.settings && typeof raw.settings === "object" ? (raw.settings as Record<string, unknown>) : {},
  };
}

/** The PUT body: only keys n8n's schema accepts, so a read-only field can't 400 the save. */
export function toPutBody(wf: N8nEditableWorkflow): N8nEditableWorkflow {
  const pick = (obj: Record<string, unknown>, keys: readonly string[]) =>
    Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
  return {
    name: wf.name,
    nodes: wf.nodes.map((n) => pick(n, N8N_NODE_KEYS) as N8nNodeJson),
    connections: wf.connections,
    settings: pick(wf.settings, N8N_SETTINGS_KEYS),
  };
}

// ── helpers ───────────────────────────────────────────────────────────────

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function findNode(wf: N8nEditableWorkflow, name: string): N8nNodeJson | undefined {
  return wf.nodes.find((n) => n.name === name);
}

function nextPosition(wf: N8nEditableWorkflow): [number, number] {
  let maxX = 0;
  let y = 300;
  for (const n of wf.nodes) {
    const p = n.position;
    if (Array.isArray(p) && typeof p[0] === "number" && p[0] >= maxX) {
      maxX = p[0];
      y = typeof p[1] === "number" ? p[1] : y;
    }
  }
  return [maxX + 220, y];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Point expressions at a renamed node, as n8n's own editor does on rename:
 * `$('Old')`, `$("Old")`, `$node["Old"]`, `$node['Old']`, `$items("Old")`.
 */
export function renameInExpressions(value: unknown, from: string, to: string): unknown {
  if (typeof value === "string") {
    if (!value.includes(from)) return value;
    const f = escapeRe(from);
    return value
      .replace(new RegExp(`\\$\\((['"])${f}\\1\\)`, "g"), (_m, q: string) => `$(${q}${to}${q})`)
      .replace(new RegExp(`\\$node\\[(['"])${f}\\1\\]`, "g"), (_m, q: string) => `$node[${q}${to}${q}]`)
      .replace(new RegExp(`\\$items\\((['"])${f}\\1`, "g"), (_m, q: string) => `$items(${q}${to}${q}`);
  }
  if (Array.isArray(value)) return value.map((v) => renameInExpressions(v, from, to));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, renameInExpressions(v, from, to)])
    );
  }
  return value;
}

function eachTargetList(
  wf: N8nEditableWorkflow,
  fn: (list: N8nWireTarget[], source: string, type: string, output: number) => N8nWireTarget[]
): void {
  for (const [source, byType] of Object.entries(wf.connections)) {
    for (const [type, outputs] of Object.entries(byType ?? {})) {
      if (!Array.isArray(outputs)) continue;
      byType[type] = outputs.map((list, output) => (list ? fn(list, source, type, output) : list));
    }
  }
}

// ── the ops ───────────────────────────────────────────────────────────────

function applyOne(wf: N8nEditableWorkflow, op: N8nEditOp, warnings: string[]): string | null {
  switch (op.op) {
    case "add_node": {
      const node = op.node;
      if (!node?.name?.trim() || !node.type?.trim()) return "add_node needs node.name and node.type.";
      if (findNode(wf, node.name)) return `A node named "${node.name}" already exists; use update_node, or pick another name.`;
      wf.nodes.push({
        ...node,
        id: typeof node.id === "string" && node.id ? node.id : randomUUID(),
        typeVersion: typeof node.typeVersion === "number" ? node.typeVersion : 1,
        position: Array.isArray(node.position) ? node.position : nextPosition(wf),
        parameters: node.parameters && typeof node.parameters === "object" ? node.parameters : {},
        // A webhook node needs its own id, or n8n can't register the address.
        ...(node.type === WEBHOOK_TYPE && !node.webhookId ? { webhookId: randomUUID() } : {}),
      } as N8nNodeJson);
      return null;
    }
    case "update_node": {
      const node = findNode(wf, op.name);
      if (!node) return `No node named "${op.name}".`;
      if (op.parameters) {
        const base = op.replaceParameters ? {} : ((node.parameters as Record<string, unknown>) ?? {});
        const next: Record<string, unknown> = { ...base };
        for (const [k, v] of Object.entries(op.parameters)) {
          if (v === null) delete next[k];
          else next[k] = v;
        }
        node.parameters = next;
      }
      for (const [k, v] of Object.entries(op.set ?? {})) {
        if (k === "name") return "Rename with rename_node, so connections and expressions follow.";
        if (k === "id" || k === "webhookId") return `A node's ${k} can't be changed (n8n and the garden track it).`;
        if (v === null) delete node[k];
        else node[k] = v;
      }
      return null;
    }
    case "rename_node": {
      const to = op.to?.trim();
      if (!to) return "rename_node needs `to`.";
      const node = findNode(wf, op.name);
      if (!node) return `No node named "${op.name}".`;
      if (to === op.name) return null;
      if (findNode(wf, to)) return `A node named "${to}" already exists.`;
      node.name = to;
      if (wf.connections[op.name]) {
        wf.connections[to] = wf.connections[op.name];
        delete wf.connections[op.name];
      }
      eachTargetList(wf, (list) => list.map((t) => (t.node === op.name ? { ...t, node: to } : t)));
      wf.nodes = wf.nodes.map((n) =>
        n.parameters ? ({ ...n, parameters: renameInExpressions(n.parameters, op.name, to) } as N8nNodeJson) : n
      );
      return null;
    }
    case "remove_node": {
      if (!findNode(wf, op.name)) return `No node named "${op.name}".`;
      wf.nodes = wf.nodes.filter((n) => n.name !== op.name);
      delete wf.connections[op.name];
      eachTargetList(wf, (list) => list.filter((t) => t.node !== op.name));
      return null;
    }
    case "connect": {
      if (!findNode(wf, op.from)) return `No node named "${op.from}".`;
      if (!findNode(wf, op.to)) return `No node named "${op.to}".`;
      const type = op.type || "main";
      const output = op.output ?? 0;
      const input = op.input ?? 0;
      if (output < 0 || input < 0 || !Number.isInteger(output) || !Number.isInteger(input)) {
        return "output and input are whole numbers from 0.";
      }
      const byType = (wf.connections[op.from] ??= {});
      const outputs = (byType[type] ??= []);
      while (outputs.length <= output) outputs.push([]);
      const list = (outputs[output] ??= []);
      if (!list.some((t) => t.node === op.to && t.index === input && t.type === type)) {
        list.push({ node: op.to, type, index: input });
      }
      return null;
    }
    case "disconnect": {
      const type = op.type || "main";
      const outputs = wf.connections[op.from]?.[type];
      let removed = 0;
      if (Array.isArray(outputs)) {
        wf.connections[op.from][type] = outputs.map((list, output) => {
          if (!list || (op.output !== undefined && op.output !== output)) return list;
          const kept = list.filter((t) => !(t.node === op.to && (op.input === undefined || t.index === op.input)));
          removed += list.length - kept.length;
          return kept;
        });
      }
      if (removed === 0) warnings.push(`disconnect: there was no ${type} wire from "${op.from}" to "${op.to}".`);
      return null;
    }
    case "set_name": {
      if (!op.name?.trim()) return "set_name needs a name.";
      wf.name = op.name.trim();
      return null;
    }
    case "set_settings": {
      for (const [k, v] of Object.entries(op.settings ?? {})) {
        if (PROTECTED_SETTINGS.has(k)) return `The setting "${k}" is managed by the garden or by the user in n8n; it can't be changed here.`;
        if (!(N8N_SETTINGS_KEYS as readonly string[]).includes(k)) {
          return `Unknown setting "${k}". Allowed: ${N8N_SETTINGS_KEYS.filter((s) => !PROTECTED_SETTINGS.has(s)).join(", ")}.`;
        }
        if (v === null) delete wf.settings[k];
        else wf.settings[k] = v;
      }
      return null;
    }
    case "replace": {
      const next = op.workflow;
      if (!Array.isArray(next?.nodes) || !next.connections || typeof next.connections !== "object") {
        return "replace needs workflow.nodes and workflow.connections.";
      }
      // Garden-owned settings survive a full rewrite.
      const kept = Object.fromEntries(Object.entries(wf.settings).filter(([k]) => PROTECTED_SETTINGS.has(k)));
      const settings = { ...(next.settings ?? wf.settings) };
      for (const k of PROTECTED_SETTINGS) delete settings[k];
      wf.name = next.name?.trim() || wf.name;
      // A node kept by name keeps its id and webhook id even if the rewrite dropped them.
      const prior = new Map(wf.nodes.map((n) => [n.name, n]));
      wf.nodes = clone(next.nodes).map((n) => {
        const old = n && typeof n.name === "string" ? prior.get(n.name) : undefined;
        if (!old) return n;
        return { ...n, id: n.id ?? old.id, ...(old.webhookId && !n.webhookId ? { webhookId: old.webhookId } : {}) };
      });
      wf.connections = clone(next.connections);
      wf.settings = { ...settings, ...kept };
      return null;
    }
    default:
      return `Unknown op "${(op as { op?: string }).op}".`;
  }
}

/** Problems that make a workflow unsavable or unrunnable from the garden. */
export function validateWorkflow(wf: N8nEditableWorkflow, wiring: GardenWiring): { error?: string; warnings: string[] } {
  const warnings: string[] = [];
  const names = new Set<string>();
  for (const n of wf.nodes) {
    if (!n || typeof n.name !== "string" || !n.name.trim()) return { error: "Every node needs a name.", warnings };
    if (typeof n.type !== "string" || !n.type.trim()) return { error: `Node "${n.name}" needs a type.`, warnings };
    if (names.has(n.name)) return { error: `Two nodes are named "${n.name}"; n8n wires nodes by name, so names must be unique.`, warnings };
    names.add(n.name);
  }
  for (const [source, byType] of Object.entries(wf.connections)) {
    if (!names.has(source)) return { error: `A wire starts at "${source}", which isn't a node.`, warnings };
    for (const outputs of Object.values(byType ?? {})) {
      for (const list of outputs ?? []) {
        for (const t of list ?? []) {
          if (!names.has(t.node)) return { error: `"${source}" is wired to "${t.node}", which isn't a node.`, warnings };
        }
      }
    }
  }
  if (wiring.webhookPath) {
    const trigger = wf.nodes.find(
      (n) => n.type === WEBHOOK_TYPE && (n.parameters as Record<string, unknown> | undefined)?.path === wiring.webhookPath
    );
    if (!trigger) {
      return {
        error: `The garden starts this flow through its Webhook node at path "${wiring.webhookPath}". Keep that node and its path (rename it if you like); add other triggers beside it.`,
        warnings,
      };
    }
    if (trigger.disabled === true) {
      return { error: `The garden's Webhook node "${trigger.name}" can't be disabled; the garden's Run starts the flow through it.`, warnings };
    }
  }
  if (wiring.credentialId) {
    const reports = wf.nodes.some((n) => {
      const creds = n.credentials as Record<string, { id?: string }> | undefined;
      return !!creds && Object.values(creds).some((c) => c?.id === wiring.credentialId);
    });
    if (!reports) {
      warnings.push(
        "No node uses the garden's callback credential any more, so runs won't report back to the garden (they'll stay 'running' until they time out). Keep a DG step that finishes the run."
      );
    }
  }
  return { warnings };
}

/** Apply ops in order to a copy; the first refusal stops and nothing is returned for saving. */
export function applyN8nEdits(
  current: N8nEditableWorkflow,
  ops: N8nEditOp[],
  wiring: GardenWiring
): N8nEditOutcome {
  const wf = clone(current);
  const warnings: string[] = [];
  for (let i = 0; i < ops.length; i += 1) {
    const error = applyOne(wf, ops[i], warnings);
    if (error) return { error: `Op ${i + 1} (${ops[i].op}): ${error} Nothing was saved.`, workflow: current, warnings };
  }
  const check = validateWorkflow(wf, wiring);
  warnings.push(...check.warnings);
  if (check.error) return { error: `${check.error} Nothing was saved.`, workflow: current, warnings };
  return { workflow: wf, warnings };
}

// ── reading aids ──────────────────────────────────────────────────────────

/** Wires as lines: `A → B` (non-default output/input/type spelled out). */
export function describeWires(wf: N8nEditableWorkflow): string[] {
  const lines: string[] = [];
  for (const [source, byType] of Object.entries(wf.connections)) {
    for (const [type, outputs] of Object.entries(byType ?? {})) {
      (outputs ?? []).forEach((list, output) => {
        for (const t of list ?? []) {
          const extra = [
            type !== "main" ? type : "",
            output !== 0 ? `output ${output}` : "",
            t.index !== 0 ? `input ${t.index}` : "",
          ].filter(Boolean);
          lines.push(`${source} → ${t.node}${extra.length ? ` (${extra.join(", ")})` : ""}`);
        }
      });
    }
  }
  return lines;
}

/** A compact outline: one line per node, then the wires. */
export function outlineWorkflow(wf: N8nEditableWorkflow): string {
  const nodes = wf.nodes.map((n) => {
    const flags = [n.disabled === true ? "disabled" : "", n.credentials ? `credentials: ${Object.keys(n.credentials as object).join(", ")}` : ""]
      .filter(Boolean)
      .join("; ");
    return `- ${n.name} — ${n.type} v${String(n.typeVersion ?? 1)}${flags ? ` (${flags})` : ""}`;
  });
  const wires = describeWires(wf);
  return [`Nodes (${wf.nodes.length}):`, ...nodes, "", `Wires (${wires.length}):`, ...(wires.length ? wires.map((w) => `- ${w}`) : ["- none"])].join("\n");
}

/** What changed between two versions, by node name (renames show as remove + add). */
export function describeChanges(before: N8nEditableWorkflow, after: N8nEditableWorkflow): string[] {
  const out: string[] = [];
  if (before.name !== after.name) out.push(`name: "${before.name}" → "${after.name}"`);
  const b = new Map(before.nodes.map((n) => [n.name, n]));
  const a = new Map(after.nodes.map((n) => [n.name, n]));
  for (const name of a.keys()) if (!b.has(name)) out.push(`added node "${name}"`);
  for (const name of b.keys()) if (!a.has(name)) out.push(`removed node "${name}"`);
  for (const [name, node] of a) {
    const prev = b.get(name);
    if (prev && stable(prev) !== stable(node)) out.push(`changed node "${name}"`);
  }
  const bw = new Set(describeWires(before));
  const aw = new Set(describeWires(after));
  for (const w of aw) if (!bw.has(w)) out.push(`wired ${w}`);
  for (const w of bw) if (!aw.has(w)) out.push(`unwired ${w}`);
  if (stable(before.settings) !== stable(after.settings)) out.push("changed settings");
  return out;
}

// ── MCP input ─────────────────────────────────────────────────────────────

/** The MCP tool's flat op object (one shape, `op` picks the fields) → a typed op. Execute judges what's missing. */
export function fromFlatOp(raw: Record<string, unknown>): N8nEditOp {
  const s = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : "");
  const n = (k: string) => (typeof raw[k] === "number" ? (raw[k] as number) : undefined);
  const obj = (k: string) => (raw[k] && typeof raw[k] === "object" && !Array.isArray(raw[k]) ? (raw[k] as Record<string, unknown>) : undefined);
  switch (raw.op) {
    case "add_node":
      return { op: "add_node", node: (obj("node") ?? {}) as Extract<N8nEditOp, { op: "add_node" }>["node"] };
    case "update_node":
      return { op: "update_node", name: s("name"), parameters: obj("parameters"), replaceParameters: raw.replaceParameters === true, set: obj("set") };
    case "rename_node":
      return { op: "rename_node", name: s("name"), to: s("to") };
    case "remove_node":
      return { op: "remove_node", name: s("name") };
    case "connect":
    case "disconnect":
      return { op: raw.op, from: s("from"), to: s("to"), output: n("output"), input: n("input"), type: s("type") || undefined };
    case "set_name":
      return { op: "set_name", name: s("name") };
    case "set_settings":
      return { op: "set_settings", settings: obj("settings") ?? {} };
    case "replace":
      return { op: "replace", workflow: (obj("workflow") ?? {}) as Extract<N8nEditOp, { op: "replace" }>["workflow"] };
    default:
      return raw as unknown as N8nEditOp;
  }
}

// ── runs ──────────────────────────────────────────────────────────────────

export interface FlowRunSummary {
  id: string;
  status: string;
  mode: string | null;
  startedAt: string | null;
  stoppedAt: string | null;
  lastNode: string | null;
  /** The run's error, then each failing node's own error. */
  errors: string[];
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Status and errors only: node OUTPUT data never leaves (it can hold anything the flow touched). */
export function summarizeExecution(raw: Record<string, unknown>): FlowRunSummary {
  const data = (raw.data ?? {}) as Record<string, unknown>;
  const resultData = (data.resultData ?? {}) as Record<string, unknown>;
  const errors: string[] = [];
  const top = resultData.error as Record<string, unknown> | undefined;
  if (top && typeof top.message === "string") {
    const where = top.node && typeof (top.node as Record<string, unknown>).name === "string" ? ` (at "${String((top.node as Record<string, unknown>).name)}")` : "";
    errors.push(`${top.message}${where}`.slice(0, 400));
  }
  const runData = (resultData.runData ?? {}) as Record<string, Array<Record<string, unknown>>>;
  for (const [nodeName, runs] of Object.entries(runData)) {
    for (const run of Array.isArray(runs) ? runs : []) {
      const err = run?.error as Record<string, unknown> | undefined;
      if (err && typeof err.message === "string") {
        const line = `"${nodeName}": ${err.message}${typeof err.description === "string" ? ` — ${err.description}` : ""}`.slice(0, 400);
        if (!errors.some((e) => e.includes(String(err.message)))) errors.push(line);
      }
    }
  }
  return {
    id: String(raw.id ?? ""),
    status: str(raw.status) ?? (raw.finished === true ? "success" : "unknown"),
    mode: str(raw.mode),
    startedAt: str(raw.startedAt),
    stoppedAt: str(raw.stoppedAt),
    lastNode: str(resultData.lastNodeExecuted),
    errors: errors.slice(0, 8),
  };
}
