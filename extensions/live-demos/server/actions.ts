/**
 * Live Demo actions, server half (LIVE-DEMOS-PLAN §6, L3).
 *
 * Reads `garden.actions.json` from the demo's site root and RESOLVES it
 * against the databases INSIDE the demo (the demo's own subtree — never the
 * pointed site folder's surroundings, never the rest of the garden). The
 * result is what a release freezes and what a draft executes live.
 *
 * `demoOwnsDatabase` is the one fence the gateway and the data tools share:
 * a database counts as the demo's only while it sits under the demo node and
 * belongs to the demo's owner. Pinned by `pnpm demos:gateway:check`.
 */

import { prisma } from "@/lib/database/client";
import { collectSubtree } from "@/lib/features/trash/subtree";
import { findEnclosingDemo } from "@/lib/domain/content/demo-nesting.server";
import { loadTable } from "@/lib/domain/data/server/queries";
import type { DataTable } from "@/lib/domain/data";
import {
  DEMO_ACTIONS_FILE,
  gatewayColumnProblem,
  isDatabaseKind,
  parseDemoActionsFile,
  type DeclaredAction,
  type DemoBackendSummary,
  type ResolvedAction,
  type ResolvedField,
} from "../lib/actions";
import { DG_HOOKS_PREFIX, type ResolvedHook } from "../lib/outbound";
import { VENDOR_PROFILES } from "../lib/vendors";
import { assistantToolProblem } from "../lib/assistant";
import { demoEnvSources, findSecretSource, type EnvSource } from "./env";
import { resolveDemoSiteRoot, type DemoPlanWithContent, type DemoRecord } from "./service";

export interface DemoActionsState {
  /** The file exists at the site root. */
  declared: boolean;
  actions: ResolvedAction[];
  /** Inbound webhooks (L4, §15.6), resolved against the same demo-only resources. */
  hooks: ResolvedHook[];
  /** Every problem, named; any error means nothing resolves (publish blocks). */
  errors: string[];
}

export interface DemoDatabase {
  id: string;
  title: string;
  /** Folder path inside the demo, e.g. "data/Leads". */
  path: string;
}

/** Databases under the demo node (live, owned by the demo's owner). */
export async function listDemoDatabases(demo: Pick<DemoRecord, "contentId" | "ownerId">): Promise<DemoDatabase[]> {
  return listDemoItems(demo, "data");
}

/** Workflows under the demo node — the only workflows a demo action or hook may run. */
export async function listDemoWorkflows(demo: Pick<DemoRecord, "contentId" | "ownerId">): Promise<DemoDatabase[]> {
  return listDemoItems(demo, "workflow");
}

/** The fence: is `databaseId` a live database inside this demo, owned by its owner? */
export async function demoOwnsDatabase(demo: Pick<DemoRecord, "contentId" | "ownerId">, databaseId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(databaseId)) return false;
  const node = await prisma.contentNode.findFirst({
    where: { id: databaseId, deletedAt: null, contentType: "data", ownerId: demo.ownerId },
    select: { id: true },
  });
  if (!node) return false;
  const enclosing = await findEnclosingDemo(databaseId);
  return enclosing?.id === demo.contentId;
}

export function matchDatabase(ref: string, databases: DemoDatabase[]): { db?: DemoDatabase; error?: string } {
  const needle = ref.trim().toLowerCase();
  const byId = databases.find((d) => d.id === ref.trim());
  if (byId) return { db: byId };
  const byPath = databases.filter((d) => d.path.toLowerCase() === needle);
  if (byPath.length === 1) return { db: byPath[0] };
  const byTitle = databases.filter((d) => d.title.trim().toLowerCase() === needle);
  if (byTitle.length === 1) return { db: byTitle[0] };
  if (byTitle.length > 1) {
    return { error: `more than one database inside the demo is called "${ref}" (${byTitle.map((d) => d.path).join(", ")}); use its path.` };
  }
  return {
    error: databases.length
      ? `no database called "${ref}" inside this demo. Databases here: ${databases.map((d) => d.path).join(", ")}.`
      : `no database called "${ref}" inside this demo — this demo has no databases yet (create one with garden_demo_data or + New inside the demo).`,
  };
}

/** Notes under the demo node — where a demo assistant's charter lives (L5). */
export async function listDemoNotes(demo: Pick<DemoRecord, "contentId" | "ownerId">): Promise<DemoDatabase[]> {
  return listDemoItems(demo, "note");
}

/** Live items of one type under the demo node, owned by the demo's owner, with their folder path inside the demo. */
async function listDemoItems(demo: Pick<DemoRecord, "contentId" | "ownerId">, contentType: "data" | "workflow" | "note"): Promise<DemoDatabase[]> {
  const subtree = await collectSubtree(demo.contentId);
  const live = subtree.filter((row) => row.deletedAt === null && row.ownerId === demo.ownerId);
  const ids = live.map((row) => row.id);
  if (ids.length === 0) return [];
  const nodes = await prisma.contentNode.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, parentId: true, title: true, contentType: true },
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const pathOf = (id: string): string => {
    const parts: string[] = [];
    let current = byId.get(id);
    let guard = 0;
    while (current && current.id !== demo.contentId && guard++ < 64) {
      parts.unshift(current.title);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return parts.join("/");
  };
  return nodes
    .filter((n) => n.contentType === contentType)
    .map((n) => ({ id: n.id, title: n.title, path: pathOf(n.id) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** The workflow fence, same shape as `demoOwnsDatabase`: re-checked at every run, not only at publish. */
export async function demoOwnsWorkflow(demo: Pick<DemoRecord, "contentId" | "ownerId">, workflowId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(workflowId)) return false;
  const node = await prisma.contentNode.findFirst({
    where: { id: workflowId, deletedAt: null, contentType: "workflow", ownerId: demo.ownerId },
    select: { id: true },
  });
  if (!node) return false;
  const enclosing = await findEnclosingDemo(workflowId);
  return enclosing?.id === demo.contentId;
}

/** The charter fence (L5), same shape again: the note must still be inside the demo when a visitor chats. */
export async function demoOwnsNote(demo: Pick<DemoRecord, "contentId" | "ownerId">, noteId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(noteId)) return false;
  const node = await prisma.contentNode.findFirst({
    where: { id: noteId, deletedAt: null, contentType: "note", ownerId: demo.ownerId },
    select: { id: true },
  });
  if (!node) return false;
  const enclosing = await findEnclosingDemo(noteId);
  return enclosing?.id === demo.contentId;
}

/** `matchDatabase`'s rule for a charter note. */
export function matchNote(ref: string, notes: DemoDatabase[]): { db?: DemoDatabase; error?: string } {
  const found = matchDatabase(ref, notes);
  if (found.db) return found;
  return {
    error: notes.length
      ? `no note called "${ref}" inside this demo. Notes here: ${notes.map((n) => n.path).join(", ")}.`
      : `no note called "${ref}" inside this demo — create the charter note inside the demo first (+ New → Note), then write who the assistant is and what it knows.`,
  };
}

/** `matchDatabase`'s rule for workflows (id, then path, then a unique title). */
export function matchWorkflow(ref: string, workflows: DemoDatabase[]): { db?: DemoDatabase; error?: string } {
  const found = matchDatabase(ref, workflows);
  if (found.db) return found;
  return {
    error: workflows.length
      ? `no workflow called "${ref}" inside this demo. Workflows here: ${workflows.map((w) => w.path).join(", ")}.`
      : `no workflow called "${ref}" inside this demo — create one inside the demo first (+ New → Workflow).`,
  };
}

function resolveOne(action: DeclaredAction, table: DataTable, db: DemoDatabase, errors: string[]): ResolvedAction | null {
  const where = `Action "${action.alias}"`;
  if (table.mode !== "inline") {
    errors.push(`${where}: "${db.title}" is a ${table.mode} database; demos read and write ordinary (inline) databases only.`);
    return null;
  }
  const live = table.columns.filter((c) => !c.deletedAt);
  const fields: ResolvedField[] = [];
  let ok = true;
  for (const f of action.fields) {
    const needle = f.column.trim().toLowerCase();
    const column = live.find((c) => c.key === f.column) ?? live.find((c) => c.name.trim().toLowerCase() === needle);
    if (!column) {
      errors.push(`${where}: no column "${f.column}" in "${db.title}". Columns: ${live.map((c) => c.name).join(", ")}.`);
      ok = false;
      continue;
    }
    const problem = gatewayColumnProblem(action.kind, column);
    if (problem) {
      errors.push(`${where}: ${problem}`);
      ok = false;
      continue;
    }
    fields.push({ field: f.field, columnKey: column.key, columnName: column.name, type: column.type });
  }
  let viewId: string | null = null;
  if (action.view) {
    const needle = action.view.toLowerCase();
    // Shared views only: a personal view is one person's lens, not a site's.
    const view = table.views.find((v) => v.access !== "personal" && (v.id === action.view || v.name.trim().toLowerCase() === needle));
    if (!view) {
      errors.push(`${where}: no shared view "${action.view}" on "${db.title}". Views: ${table.views.filter((v) => v.access !== "personal").map((v) => v.name).join(", ") || "(none)"}.`);
      ok = false;
    } else viewId = view.id;
  }
  if (!ok) return null;
  return { alias: action.alias, kind: action.kind, databaseId: db.id, databaseTitle: db.title, fields, viewId, limit: action.limit, rows: action.rows };
}

/** The actions file's text, if the site root has one. */
export function findActionsFileText(demo: DemoRecord, site: DemoPlanWithContent): { nodeId: string; text: string } | null {
  const rootId = resolveDemoSiteRoot(demo);
  const node = site.nodes.find((n) => n.parentId === rootId && n.title === DEMO_ACTIONS_FILE && n.contentType === "code");
  if (!node) return null;
  const text = site.texts.get(node.id);
  return text === undefined ? null : { nodeId: node.id, text };
}

/** Parse + resolve the demo's actions and hooks as they stand now. */
export async function resolveDemoActions(demo: DemoRecord, site: DemoPlanWithContent): Promise<DemoActionsState> {
  const file = findActionsFileText(demo, site);
  if (!file) return { declared: false, actions: [], hooks: [], errors: [] };
  const parsed = parseDemoActionsFile(file.text);
  const errors = [...parsed.errors];
  if (parsed.actions.length === 0 && parsed.hooks.length === 0) return { declared: true, actions: [], hooks: [], errors };

  const needsDatabases = parsed.actions.some((a) => isDatabaseKind(a.kind)) || parsed.hooks.some((h) => h.database);
  const needsWorkflows = parsed.actions.some((a) => a.kind === "workflow") || parsed.hooks.some((h) => h.workflow);
  const needsSecrets = parsed.actions.some((a) => a.kind === "vendor") || parsed.hooks.length > 0;
  const needsNotes = parsed.actions.some((a) => a.kind === "ai");
  const [databases, workflows, sources, notes] = await Promise.all([
    needsDatabases ? listDemoDatabases(demo) : Promise.resolve([] as DemoDatabase[]),
    needsWorkflows ? listDemoWorkflows(demo) : Promise.resolve([] as DemoDatabase[]),
    needsSecrets ? demoEnvSources(demo) : Promise.resolve([] as EnvSource[]),
    needsNotes ? listDemoNotes(demo) : Promise.resolve([] as DemoDatabase[]),
  ]);
  const tables = new Map<string, DataTable | null>();
  const tableFor = async (db: DemoDatabase): Promise<DataTable | null> => {
    if (!tables.has(db.id)) tables.set(db.id, await loadTable(db.id));
    return tables.get(db.id) ?? null;
  };
  /** Only the NAME is checked here; the value is read at call time and never leaves the server. */
  const secretExists = (where: string, name: string): boolean => {
    const found = findSecretSource(sources, name);
    if (!found.source) errors.push(`${where}: ${found.error}`);
    return !!found.source;
  };

  const actions: ResolvedAction[] = [];
  for (const action of parsed.actions) {
    const where = `Action "${action.alias}"`;
    const outbound: ResolvedAction = {
      alias: action.alias,
      kind: action.kind,
      databaseId: "",
      databaseTitle: "",
      fields: [],
      viewId: null,
      limit: 0,
      rows: "all",
      input: action.input,
      dailyCap: action.dailyCap,
    };
    if (action.kind === "email") {
      actions.push({ ...outbound, email: action.email });
      continue;
    }
    if (action.kind === "workflow") {
      const match = matchWorkflow(action.workflow ?? "", workflows);
      if (!match.db) errors.push(`${where}: ${match.error}`);
      else actions.push({ ...outbound, workflowId: match.db.id, workflowTitle: match.db.title });
      continue;
    }
    if (action.kind === "vendor") {
      if (action.vendor && secretExists(where, action.vendor.secret)) actions.push({ ...outbound, vendor: action.vendor });
      continue;
    }
    if (action.kind === "ai") {
      const ai = action.ai;
      if (!ai) continue;
      const match = matchNote(ai.charter, notes);
      if (!match.db) errors.push(`${where}: ${match.error}`);
      // No tools into the garden (§7): only this file's read-only actions.
      const toolProblems = ai.tools.map((t) => assistantToolProblem(t, parsed.actions)).filter((p): p is string => Boolean(p));
      for (const p of toolProblems) errors.push(`${where}: tool ${p}`);
      if (match.db && toolProblems.length === 0) {
        actions.push({ ...outbound, ai: { charterId: match.db.id, charterTitle: match.db.title, tools: ai.tools, dailyBudgetUsd: ai.dailyBudgetUsd } });
      }
      continue;
    }
    const match = matchDatabase(action.database, databases);
    if (!match.db) {
      errors.push(`${where}: ${match.error}`);
      continue;
    }
    const table = await tableFor(match.db);
    if (!table) {
      errors.push(`${where}: "${match.db.title}" couldn't be loaded.`);
      continue;
    }
    const resolved = resolveOne(action, table, match.db, errors);
    if (resolved) actions.push(resolved);
  }

  const hooks: ResolvedHook[] = [];
  for (const hook of parsed.hooks) {
    const where = `Hook "${hook.name}"`;
    const secretOk = secretExists(where, hook.secret);
    if (hook.workflow) {
      const match = matchWorkflow(hook.workflow, workflows);
      if (!match.db) errors.push(`${where}: ${match.error}`);
      else if (secretOk) hooks.push({ name: hook.name, verifier: hook.verifier, secret: hook.secret, header: hook.header, databaseId: null, columns: [], workflowId: match.db.id });
      continue;
    }
    const match = matchDatabase(hook.database ?? "", databases);
    if (!match.db) {
      errors.push(`${where}: ${match.error}`);
      continue;
    }
    const table = await tableFor(match.db);
    if (!table || table.mode !== "inline") {
      errors.push(`${where}: "${match.db.title}" ${table ? "isn't an ordinary (inline) database" : "couldn't be loaded"}.`);
      continue;
    }
    const live = table.columns.filter((c) => !c.deletedAt);
    const columns: ResolvedHook["columns"] = [];
    let ok = secretOk;
    for (const f of hook.fields) {
      const needle = f.column.trim().toLowerCase();
      const column = live.find((c) => c.key === f.column) ?? live.find((c) => c.name.trim().toLowerCase() === needle);
      const problem = column ? gatewayColumnProblem("db.insert", column) : `no column "${f.column}" in "${match.db.title}".`;
      if (problem) {
        errors.push(`${where}: ${problem}`);
        ok = false;
      } else columns.push({ columnKey: column.key, columnName: column.name, type: column.type, path: f.path });
    }
    if (ok) hooks.push({ name: hook.name, verifier: hook.verifier, secret: hook.secret, header: hook.header, databaseId: match.db.id, columns, workflowId: null });
  }
  return errors.length ? { declared: true, actions: [], hooks: [], errors } : { declared: true, actions, hooks, errors };
}

/** Everything the Live Demo tab shows about the demo's backend. */
export async function summarizeDemoBackend(demo: DemoRecord, site: DemoPlanWithContent): Promise<DemoBackendSummary> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [state, databases, release, grouped, env, workflows, recordRows] = await Promise.all([
    resolveDemoActions(demo, site),
    listDemoDatabases(demo),
    demo.currentReleaseId ? prisma.demoRelease.findUnique({ where: { id: demo.currentReleaseId }, select: { manifest: true } }) : null,
    prisma.demoEvent.groupBy({
      by: ["outcome"],
      where: { demoId: demo.contentId, kind: "action", draft: false, at: { gte: weekAgo } },
      _count: { _all: true },
    }),
    demoEnvSources(demo),
    listDemoWorkflows(demo),
    prisma.demoEvent.findMany({
      where: { demoId: demo.contentId, kind: "record", outcome: "ok" },
      orderBy: { at: "desc" },
      take: 200,
      select: { id: true, path: true, reason: true, at: true },
    }),
  ]);
  const released = ((release?.manifest as { actions?: ResolvedAction[] } | null)?.actions ?? []).map((a) => a.alias);
  const activity = { ok: 0, denied: 0, limited: 0, error: 0 };
  for (const row of grouped) {
    if (row.outcome in activity) activity[row.outcome as keyof typeof activity] = row._count._all;
  }
  return {
    declared: state.declared,
    errors: state.errors,
    actions: state.actions.map((a) => ({
      alias: a.alias,
      kind: a.kind,
      // What the action touches: a database, a workflow, a vendor, or email.
      databaseTitle:
        a.databaseTitle ||
        a.workflowTitle ||
        (a.vendor ? VENDOR_PROFILES[a.vendor.profile].label : a.kind === "email" ? "Email (Resend)" : a.ai ? `Assistant · charter "${a.ai.charterTitle}"` : ""),
      // An assistant lists its tools where other actions list their fields.
      fields: a.ai ? a.ai.tools : a.fields.length ? a.fields.map((f) => f.field) : (a.input ?? []).map((i) => i.field),
      enabled: !demo.settings.actionsDisabled.includes(a.alias),
      inRelease: released.includes(a.alias),
    })),
    releaseOnly: released.filter((alias) => !state.actions.some((a) => a.alias === alias)),
    assistant: (() => {
      const a = state.actions.find((x) => x.ai);
      return a?.ai ? { alias: a.alias, charterTitle: a.ai.charterTitle, dailyBudgetUsd: a.ai.dailyBudgetUsd, tools: a.ai.tools } : null;
    })(),
    databases: databases.map((d) => {
      const seed = demo.settings.seeds[d.id];
      return { id: d.id, path: d.path, seed: seed ? { rows: seed.rows, savedAt: seed.savedAt } : null };
    }),
    thirdPartyInDrafts: demo.settings.thirdPartyInDrafts,
    activity7d: activity,
    env,
    hooks: state.hooks.map((h) => {
      const title = h.workflowId ? workflows.find((w) => w.id === h.workflowId)?.title : databases.find((d) => d.id === h.databaseId)?.title;
      return { name: h.name, verifier: h.verifier, target: title ?? "", path: `${DG_HOOKS_PREFIX}${h.name}` };
    }),
    records: recordRows.map((r) => {
      const [vendor = "", ...rest] = (r.path ?? "").split(":");
      return { eventId: r.id, vendor, id: rest[rest.length - 1] ?? "", alias: (r.reason ?? "").split(" · ")[0] ?? "", at: r.at.toISOString() };
    }),
  };
}
