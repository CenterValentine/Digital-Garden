/**
 * Live Demo actions (LIVE-DEMOS-PLAN §6, L3): the pure half.
 *
 * A demo declares its backend in ONE file at its site root,
 * `garden.actions.json` — written by whoever builds the demo (Claude Code in
 * Finder, a phone AI through garden_demo_write, the user in DG). The file is
 * never served. At publish its actions are RESOLVED (database and column
 * names → ids and stable column keys) and frozen into the release, so a
 * published site and what its backend may do change together, and rollback
 * restores both. Data is live; actions are frozen.
 *
 *   {
 *     "actions": {
 *       "lead-form":    { "kind": "db.insert", "database": "Leads", "fields": ["Name", "Email"] },
 *       "testimonials": { "kind": "db.read", "database": "Quotes", "view": "Approved",
 *                         "fields": { "quote": "Quote", "author": "Author" }, "limit": 20 }
 *     }
 *   }
 *
 * `fields` names what the page sends and receives: a list uses the column
 * names as the JSON keys; a map gives JSON key → column name. Columns are
 * pinned by their immutable `key`, so renaming a column in DG never breaks a
 * published page; removing one makes the action refuse with a reason.
 *
 * Pure — imported by the gateway, the publish path, the Live Demo tab and
 * `scripts/validate-demo-gateway.ts`.
 */

import { stripPrivateText } from "@/lib/domain/content/private-content";
import {
  EMAIL_LIMITS,
  parseEmail,
  parseHooks,
  parseInputs,
  parseVendorCall,
  type DeclaredEmail,
  type DeclaredHook,
  type DeclaredInput,
  type DeclaredVendorCall,
} from "./outbound";
import { VENDOR_LIMITS } from "./vendors";
import { DEMO_ASSISTANT_LIMITS, parseAssistant, type DeclaredAssistant } from "./assistant";

export const DEMO_ACTIONS_FILE = "garden.actions.json";

/** Paths under this prefix on a demo host belong to the garden, never to the site. */
export const DG_RESERVED_PREFIX = "/_dg/";
export const DG_SDK_PATH = "/_dg/sdk.js";
/** Chat formatting for demo pages (L5): marked + DOMPurify, loaded by `dg.chat(…, { into })` / `dg.format()`. */
export const DG_FORMAT_PATH = "/_dg/format.js";
export const DG_API_PREFIX = "/_dg/api/";
export const DG_TRACK_PATH = "/_dg/track";

export type DemoActionKind = "db.read" | "db.insert" | "email" | "workflow" | "vendor" | "ai";
export const DEMO_ACTION_KINDS: readonly DemoActionKind[] = ["db.read", "db.insert", "email", "workflow", "vendor", "ai"];

/** The database kinds (L3): `database` + `fields`. The rest (L4) take typed `input`. */
export function isDatabaseKind(kind: DemoActionKind): boolean {
  return kind === "db.read" || kind === "db.insert";
}

/** `rows: "visitor"` shows each visitor only the rows they inserted. */
export type DemoReadScope = "all" | "visitor";

export interface DeclaredField {
  /** The JSON key the page uses. */
  field: string;
  /** The column's name (or key) as written in the file. */
  column: string;
}

export interface DeclaredAction {
  alias: string;
  kind: DemoActionKind;
  /** db kinds; "" otherwise. */
  database: string;
  fields: DeclaredField[];
  view: string | null;
  limit: number;
  rows: DemoReadScope;
  /** L4 kinds: what the page sends. */
  input: DeclaredInput[];
  email: DeclaredEmail | null;
  /** `workflow`: a workflow item inside the demo (title or path). */
  workflow: string | null;
  vendor: DeclaredVendorCall | null;
  /** Calls per day across all visitors (email, vendor); null = the kind's default. */
  dailyCap: number | null;
  /** `ai` (L5): the demo assistant — its charter note, its tools, its daily budget. */
  ai?: DeclaredAssistant | null;
}

export interface ResolvedField {
  field: string;
  columnKey: string;
  columnName: string;
  type: string;
}

/** What a release freezes, and what the gateway executes. */
export interface ResolvedAction {
  alias: string;
  kind: DemoActionKind;
  /** db kinds; "" otherwise. */
  databaseId: string;
  databaseTitle: string;
  fields: ResolvedField[];
  viewId: string | null;
  limit: number;
  rows: DemoReadScope;
  /** L4 kinds. Releases frozen before L4 have none of these (read with `?? `). */
  input?: DeclaredInput[];
  email?: DeclaredEmail | null;
  workflowId?: string | null;
  workflowTitle?: string | null;
  vendor?: DeclaredVendorCall | null;
  dailyCap?: number | null;
  /** L5 `ai`: the charter note (resolved inside the demo), the tool aliases, the daily budget. */
  ai?: ResolvedAssistant | null;
}

export interface ResolvedAssistant {
  charterId: string;
  charterTitle: string;
  /** Aliases of this release's read-only actions the assistant may call (db.read, GET vendor calls). */
  tools: string[];
  dailyBudgetUsd: number;
}

export const GATEWAY_LIMITS = {
  maxActions: 30,
  maxFields: 30,
  maxBodyBytes: 16_384,
  maxTextChars: 2_000,
  maxLongTextChars: 10_000,
  readDefault: 50,
  readMax: 100,
  /** Per visitor (IP), per action, per minute. */
  perVisitorPerMinute: {
    "db.read": 60,
    "db.insert": 10,
    email: EMAIL_LIMITS.perVisitorPerMinute,
    workflow: 10,
    vendor: VENDOR_LIMITS.perVisitorPerMinute,
    ai: DEMO_ASSISTANT_LIMITS.perVisitorPerMinute,
  } as Record<DemoActionKind, number>,
  /** Every call to one demo, per hour — the backstop when IPs rotate. */
  perDemoPerHour: 3_000,
  trackPerVisitorPerMinute: 120,
} as const;

const ALIAS = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

export function isDemoActionAlias(value: string): boolean {
  return ALIAS.test(value);
}

/** Is this request path the garden's (SDK, gateway, tracking), not the site's? */
export function isReservedDemoPath(pathname: string): boolean {
  return pathname === "/_dg" || pathname.startsWith(DG_RESERVED_PREFIX);
}

export interface ActionsFileParse {
  actions: DeclaredAction[];
  hooks: DeclaredHook[];
  errors: string[];
}

function fieldName(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64 || CONTROL.test(trimmed)) return null;
  return trimmed;
}

/** Parse `garden.actions.json`. Every problem is named; a file with errors resolves nothing. */
export function parseDemoActionsFile(text: string): ActionsFileParse {
  const errors: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { actions: [], hooks: [], errors: [`${DEMO_ACTIONS_FILE} isn't valid JSON: ${error instanceof Error ? error.message : "parse error"}.`] };
  }
  const root = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const table = root?.actions;
  if (!table || typeof table !== "object" || Array.isArray(table)) {
    return { actions: [], hooks: [], errors: [`${DEMO_ACTIONS_FILE} needs an "actions" object: { "actions": { "<name>": { "kind": … } } }.`] };
  }
  for (const key of Object.keys(root ?? {})) {
    if (key !== "actions" && key !== "hooks") errors.push(`${DEMO_ACTIONS_FILE}: unknown top-level key "${key}" (only "actions" and "hooks").`);
  }
  const hooks = parseHooks(root?.hooks, errors);
  const entries = Object.entries(table as Record<string, unknown>);
  if (entries.length > GATEWAY_LIMITS.maxActions) errors.push(`At most ${GATEWAY_LIMITS.maxActions} actions per demo.`);

  const actions: DeclaredAction[] = [];
  for (const [alias, value] of entries.slice(0, GATEWAY_LIMITS.maxActions)) {
    const where = `Action "${alias}"`;
    if (!ALIAS.test(alias)) {
      errors.push(`${where}: names use lowercase letters, digits and hyphens (up to 40), e.g. "lead-form".`);
      continue;
    }
    const spec = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    if (!spec) {
      errors.push(`${where}: must be an object.`);
      continue;
    }
    const kind = spec.kind as DemoActionKind;
    if (!DEMO_ACTION_KINDS.includes(kind)) {
      errors.push(`${where}: "kind" must be one of ${DEMO_ACTION_KINDS.map((k) => `"${k}"`).join(", ")}.`);
      continue;
    }
    if (!isDatabaseKind(kind)) {
      const outbound = parseOutboundAction(alias, kind, spec, where, errors);
      if (outbound) actions.push(outbound);
      continue;
    }
    const database = typeof spec.database === "string" ? spec.database.trim() : "";
    if (!database) {
      errors.push(`${where}: "database" names a database inside this demo.`);
      continue;
    }
    const fields: DeclaredField[] = [];
    const rawFields = spec.fields;
    if (Array.isArray(rawFields)) {
      for (const entry of rawFields) {
        const name = typeof entry === "string" ? fieldName(entry) : null;
        if (!name) errors.push(`${where}: every entry in "fields" is a column name.`);
        else fields.push({ field: name, column: name });
      }
    } else if (rawFields && typeof rawFields === "object") {
      for (const [key, column] of Object.entries(rawFields as Record<string, unknown>)) {
        const field = fieldName(key);
        const col = typeof column === "string" ? fieldName(column) : null;
        if (!field || !col) errors.push(`${where}: "fields" maps a JSON key to a column name.`);
        else fields.push({ field, column: col });
      }
    } else {
      errors.push(`${where}: "fields" lists the columns it ${kind === "db.read" ? "returns" : "accepts"}.`);
      continue;
    }
    if (fields.length === 0) {
      errors.push(`${where}: "fields" can't be empty.`);
      continue;
    }
    if (fields.length > GATEWAY_LIMITS.maxFields) errors.push(`${where}: at most ${GATEWAY_LIMITS.maxFields} fields.`);
    const seen = new Set<string>();
    for (const f of fields) {
      if (seen.has(f.field)) errors.push(`${where}: field "${f.field}" appears twice.`);
      seen.add(f.field);
    }

    let view: string | null = null;
    let limit: number = GATEWAY_LIMITS.readDefault;
    let rows: DemoReadScope = "all";
    if (kind === "db.read") {
      if (spec.view !== undefined) {
        if (typeof spec.view !== "string" || !spec.view.trim()) errors.push(`${where}: "view" is a saved view's name.`);
        else view = spec.view.trim();
      }
      if (spec.limit !== undefined) {
        const n = Number(spec.limit);
        if (!Number.isInteger(n) || n < 1 || n > GATEWAY_LIMITS.readMax) errors.push(`${where}: "limit" is 1–${GATEWAY_LIMITS.readMax}.`);
        else limit = n;
      }
      if (spec.rows !== undefined) {
        if (spec.rows !== "all" && spec.rows !== "visitor") errors.push(`${where}: "rows" is "all" or "visitor" (only the rows this visitor inserted).`);
        else rows = spec.rows;
      }
    } else {
      for (const key of ["view", "limit", "rows"]) {
        if (spec[key] !== undefined) errors.push(`${where}: "${key}" applies to db.read only.`);
      }
    }
    for (const key of Object.keys(spec)) {
      if (!["kind", "database", "fields", "view", "limit", "rows"].includes(key)) errors.push(`${where}: unknown setting "${key}".`);
    }
    actions.push({
      alias,
      kind,
      database,
      fields: fields.slice(0, GATEWAY_LIMITS.maxFields),
      view,
      limit,
      rows,
      input: [],
      email: null,
      workflow: null,
      vendor: null,
      dailyCap: null,
    });
  }
  const assistants = actions.filter((a) => a.kind === "ai");
  if (assistants.length > 1) errors.push(`At most one "ai" action per demo (found ${assistants.map((a) => `"${a.alias}"`).join(", ")}).`);
  return { actions, hooks, errors };
}

const OUTBOUND_KEYS: Record<string, string[]> = {
  email: ["kind", "input", "to", "toInput", "allowDomains", "subject", "replyTo", "fromName", "dailyCap"],
  workflow: ["kind", "input", "workflow"],
  vendor: ["kind", "input", "profile", "secret", "method", "path", "query", "body", "response", "dailyCap"],
  ai: ["kind", "charter", "tools", "dailyBudgetUsd"],
};

function parseOutboundAction(alias: string, kind: DemoActionKind, spec: Record<string, unknown>, where: string, errors: string[]): DeclaredAction | null {
  const before = errors.length;
  if (kind === "ai") {
    for (const key of Object.keys(spec)) {
      if (!OUTBOUND_KEYS.ai.includes(key)) errors.push(`${where}: unknown setting "${key}" for an ai action.`);
    }
    const ai = parseAssistant(spec, where, errors);
    return errors.length === before && ai
      ? { alias, kind, database: "", fields: [], view: null, limit: 0, rows: "all", input: [], email: null, workflow: null, vendor: null, dailyCap: null, ai }
      : null;
  }
  const input = parseInputs(spec.input, where, errors);
  for (const key of Object.keys(spec)) {
    if (!OUTBOUND_KEYS[kind].includes(key)) errors.push(`${where}: unknown setting "${key}" for a ${kind} action.`);
  }
  let dailyCap: number | null = null;
  if (spec.dailyCap !== undefined) {
    const max = kind === "email" ? EMAIL_LIMITS.perDemoPerDayMax : VENDOR_LIMITS.perDemoPerDayMax;
    const n = Number(spec.dailyCap);
    if (!Number.isInteger(n) || n < 1 || n > max) errors.push(`${where}: "dailyCap" is 1–${max}.`);
    else dailyCap = n;
  }
  const base: DeclaredAction = { alias, kind, database: "", fields: [], view: null, limit: 0, rows: "all", input, email: null, workflow: null, vendor: null, dailyCap };
  if (kind === "email") base.email = parseEmail(spec, input, where, errors);
  else if (kind === "workflow") {
    base.workflow = typeof spec.workflow === "string" && spec.workflow.trim() ? spec.workflow.trim() : null;
    if (!base.workflow) errors.push(`${where}: "workflow" names a workflow item inside this demo.`);
  } else if (kind === "vendor") base.vendor = parseVendorCall(spec, input, where, errors);
  return errors.length === before ? base : null;
}

// ── Column types the gateway may touch ────────────────────────────────────

/**
 * Values the gateway may RETURN. Relations, people, content links and files
 * point at things outside the demo (titles, people, garden items), and
 * computed columns can pull values through those links — none of them leave.
 */
export const GATEWAY_READABLE_TYPES: ReadonlySet<string> = new Set([
  "text",
  "longText",
  "number",
  "checkbox",
  "date",
  "select",
  "multiSelect",
  "status",
  "url",
  "email",
  "phone",
  "createdAt",
  "updatedAt",
]);

/** Values a visitor may WRITE. */
export const GATEWAY_WRITABLE_TYPES: ReadonlySet<string> = new Set([
  "text",
  "longText",
  "number",
  "checkbox",
  "date",
  "select",
  "multiSelect",
  "status",
  "url",
  "email",
  "phone",
]);

export interface GatewayColumn {
  key: string;
  name: string;
  type: string;
  config?: { options?: Array<{ id: string; label: string }> } | null;
}

/** Why `kind` can't use `column`, or null when it can. */
export function gatewayColumnProblem(kind: DemoActionKind, column: GatewayColumn): string | null {
  const allowed = kind === "db.read" ? GATEWAY_READABLE_TYPES : GATEWAY_WRITABLE_TYPES;
  if (allowed.has(column.type)) return null;
  return kind === "db.read"
    ? `column "${column.name}" is a ${column.type} column, which a demo can't read (it points outside the demo or is computed from links).`
    : `column "${column.name}" is a ${column.type} column, which a visitor can't write.`;
}

function optionLabel(column: GatewayColumn, id: unknown): string | null {
  return column.config?.options?.find((o) => o.id === id)?.label ?? null;
}

/** One cell as the page receives it. Text passes through the private-content strip. */
export function gatewayCellOut(
  column: GatewayColumn,
  value: unknown,
  row: { createdAt: Date | string; updatedAt: Date | string },
): unknown {
  switch (column.type) {
    case "createdAt":
      return new Date(row.createdAt).toISOString();
    case "updatedAt":
      return new Date(row.updatedAt).toISOString();
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    case "checkbox":
      return value === true;
    case "select":
    case "status":
      return optionLabel(column, value);
    case "multiSelect":
      return Array.isArray(value) ? value.map((id) => optionLabel(column, id)).filter((l): l is string => Boolean(l)) : [];
    default:
      if (value === undefined || value === null) return null;
      return stripPrivateText(Array.isArray(value) ? value.join(" ") : String(value));
  }
}

export interface CellIn {
  value?: unknown;
  error?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function optionId(column: GatewayColumn, label: unknown): string | null {
  if (typeof label !== "string") return null;
  const needle = label.trim().toLowerCase();
  return column.config?.options?.find((o) => o.label.trim().toLowerCase() === needle)?.id ?? null;
}

/**
 * One visitor-sent value → the stored cell. Strict: a visitor never creates a
 * select option, never sends an object, never exceeds the size caps.
 */
export function gatewayCellIn(column: GatewayColumn, raw: unknown): CellIn {
  const name = column.name;
  if (raw === null || raw === undefined || raw === "") return { value: null };
  switch (column.type) {
    case "number": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
      return Number.isFinite(n) ? { value: n } : { error: `${name} must be a number.` };
    }
    case "checkbox":
      return typeof raw === "boolean" ? { value: raw } : { error: `${name} must be true or false.` };
    case "date": {
      const text = typeof raw === "string" ? raw.trim() : "";
      return DATE.test(text) && !Number.isNaN(Date.parse(text)) ? { value: text } : { error: `${name} must be a date like 2026-12-31.` };
    }
    case "select":
    case "status": {
      const id = optionId(column, raw);
      return id ? { value: id } : { error: `${name} must be one of: ${(column.config?.options ?? []).map((o) => o.label).join(", ")}.` };
    }
    case "multiSelect": {
      const list = Array.isArray(raw) ? raw : [raw];
      if (list.length > 20) return { error: `${name} takes at most 20 choices.` };
      const ids: string[] = [];
      for (const label of list) {
        const id = optionId(column, label);
        if (!id) return { error: `${name} choices must be among: ${(column.config?.options ?? []).map((o) => o.label).join(", ")}.` };
        if (!ids.includes(id)) ids.push(id);
      }
      return { value: ids };
    }
    default: {
      if (typeof raw !== "string" && typeof raw !== "number") return { error: `${name} must be text.` };
      const text = String(raw).trim();
      const max = column.type === "longText" ? GATEWAY_LIMITS.maxLongTextChars : GATEWAY_LIMITS.maxTextChars;
      if (text.length > max) return { error: `${name} is longer than ${max} characters.` };
      if (column.type === "email" && text && !EMAIL.test(text)) return { error: `${name} must be an email address.` };
      if (column.type === "url" && text && !/^https?:\/\/\S+$/i.test(text)) return { error: `${name} must be a web address starting with http:// or https://.` };
      return { value: text };
    }
  }
}

/**
 * A visitor's insert body → cells keyed by column key. Unknown fields are
 * refused by name (a typo should fail loudly, not drop data silently).
 */
export function gatewayInsertCells(
  action: Pick<ResolvedAction, "fields">,
  columnsByKey: Map<string, GatewayColumn>,
  body: unknown,
): { cells: Record<string, unknown>; errors: string[] } {
  const errors: string[] = [];
  const cells: Record<string, unknown> = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { cells, errors: [`Send a JSON object with: ${action.fields.map((f) => f.field).join(", ")}.`] };
  }
  const byField = new Map(action.fields.map((f) => [f.field, f]));
  for (const [field, raw] of Object.entries(body as Record<string, unknown>)) {
    const spec = byField.get(field);
    if (!spec) {
      errors.push(`"${field}" isn't a field of this action. Fields: ${action.fields.map((f) => f.field).join(", ")}.`);
      continue;
    }
    const column = columnsByKey.get(spec.columnKey);
    if (!column) {
      errors.push(`The column behind "${field}" was removed from the database.`);
      continue;
    }
    const cell = gatewayCellIn(column, raw);
    if (cell.error) errors.push(cell.error);
    else if (cell.value !== null) cells[column.key] = cell.value;
  }
  if (errors.length === 0 && Object.keys(cells).length === 0) errors.push("Nothing to save: every field was empty.");
  return { cells, errors };
}

/** A gateway refusal's HTTP status and the event outcome it logs. */
export type GatewayOutcome = "ok" | "denied" | "limited" | "expired" | "error";

/** The Live Demo tab's view of a demo's backend. */
export interface DemoBackendSummary {
  /** `garden.actions.json` exists at the site root. */
  declared: boolean;
  /** Problems in the file as it stands (they block the next publish). */
  errors: string[];
  actions: Array<{
    alias: string;
    kind: DemoActionKind;
    databaseTitle: string;
    fields: string[];
    enabled: boolean;
    /** In the PUBLISHED release (false: only in the file — publish to take it live). */
    inRelease: boolean;
  }>;
  /** Live in the published release but gone from the file (the next publish drops them). */
  releaseOnly: string[];
  databases: Array<{ id: string; path: string; seed: { rows: number; savedAt: string } | null }>;
  thirdPartyInDrafts: boolean;
  /** Gateway calls in the last 7 days, by outcome (published site only). */
  activity7d: { ok: number; denied: number; limited: number; error: number };
  /** `.env` items the demo's actions can read: inside the demo, then linked (V11). NAMES only. */
  env: Array<{ id: string; title: string; linked: boolean; names: string[] }>;
  /** Inbound webhooks in the file as it stands; `path` is what the vendor is given (on the demo host). */
  hooks: Array<{ name: string; verifier: string; target: string; path: string }>;
  /** The demo's assistant (L5) as the file stands, or null. */
  assistant: { alias: string; charterTitle: string; dailyBudgetUsd: number; tools: string[] } | null;
  /** Vendor records demo actions created (V9), newest first, not yet deleted. */
  records: Array<{ eventId: string; vendor: string; id: string; alias: string; at: string }>;
}
