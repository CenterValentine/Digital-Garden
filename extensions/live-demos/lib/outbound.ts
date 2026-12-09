/**
 * Outbound and inbound actions (LIVE-DEMOS-PLAN L4, §6 and §15) — the pure half.
 *
 * `garden.actions.json` gains three action kinds and a `hooks` section:
 *
 *   "contact":  { "kind": "email", "to": ["sales@acme.test"], "subject": "Lead: {name}",
 *                 "input": { "name": "text", "email": "email", "message": "longText" }, "replyTo": "email" }
 *   "signup":   { "kind": "workflow", "workflow": "Signup flow", "input": { "email": "email" } }
 *   "contact-create": { "kind": "vendor", "profile": "hubspot", "secret": "HUBSPOT_TOKEN",
 *                 "method": "POST", "path": "/crm/v3/objects/contacts",
 *                 "input": { "email": "email" }, "body": { "properties": { "email": "{input.email}" } },
 *                 "response": ["id"] }
 *
 *   "hooks": { "payments": { "verifier": "stripe", "secret": "STRIPE_WEBHOOK_SECRET",
 *              "database": "Payments", "fields": { "Event": "type", "Amount": "data.object.amount" } } }
 *
 * The page never names a host, a recipient or a secret: those are fixed in
 * the file and frozen at publish. A visitor only fills declared inputs.
 */

import { isVendorId, liveKeyVendor, vendorForKey, VENDOR_LIMITS, VENDOR_PROFILES, type VendorId } from "./vendors";

// ── Typed inputs (email · workflow · vendor) ───────────────────────────────

export type InputType = "text" | "longText" | "email" | "url" | "number" | "boolean" | "choice";
const INPUT_TYPES: readonly string[] = ["text", "longText", "email", "url", "number", "boolean"];

export interface DeclaredInput {
  field: string;
  type: InputType;
  /** `choice`: the allowed values (a list in the file). */
  options?: string[];
  required: boolean;
}

const FIELD = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = { text: 2_000, longText: 10_000 } as const;

/** `"input": { "email": "email", "plan": ["free", "pro"], "note": "text?" }` — a trailing ? = optional. */
export function parseInputs(raw: unknown, where: string, errors: string[]): DeclaredInput[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push(`${where}: "input" maps each field the page sends to its type (text, longText, email, url, number, boolean, or a list of choices).`);
    return [];
  }
  const out: DeclaredInput[] = [];
  for (const [field, spec] of Object.entries(raw as Record<string, unknown>)) {
    if (!FIELD.test(field)) {
      errors.push(`${where}: input "${field}" — names use letters, digits, _ and -.`);
      continue;
    }
    if (Array.isArray(spec)) {
      const options = spec.filter((o): o is string => typeof o === "string" && o.length > 0 && o.length <= 100);
      if (options.length === 0 || options.length !== spec.length || options.length > 50) errors.push(`${where}: input "${field}" — a choice list holds 1–50 strings.`);
      else out.push({ field, type: "choice", options, required: true });
      continue;
    }
    const text = typeof spec === "string" ? spec.trim() : "";
    const optional = text.endsWith("?");
    const type = optional ? text.slice(0, -1) : text;
    if (!INPUT_TYPES.includes(type)) {
      errors.push(`${where}: input "${field}" — type is one of ${INPUT_TYPES.join(", ")} (or a list of choices); add ? for optional.`);
      continue;
    }
    out.push({ field, type: type as InputType, required: !optional });
  }
  if (out.length > 30) errors.push(`${where}: at most 30 inputs.`);
  return out.slice(0, 30);
}

/** A visitor's body → validated values. Strict: undeclared fields refused by name, no objects. */
export function validateInputs(inputs: DeclaredInput[], body: unknown): { values: Record<string, string | number | boolean>; errors: string[] } {
  const values: Record<string, string | number | boolean> = {};
  const errors: string[] = [];
  if (body === undefined || body === null) body = {};
  if (typeof body !== "object" || Array.isArray(body)) return { values, errors: ["Send a JSON object."] };
  const byField = new Map(inputs.map((i) => [i.field, i]));
  for (const key of Object.keys(body as Record<string, unknown>)) {
    if (!byField.has(key)) errors.push(`"${key}" isn't an input of this action. Inputs: ${inputs.map((i) => i.field).join(", ") || "(none)"}.`);
  }
  for (const input of inputs) {
    const raw = (body as Record<string, unknown>)[input.field];
    if (raw === undefined || raw === null || raw === "") {
      if (input.required) errors.push(`${input.field} is required.`);
      continue;
    }
    switch (input.type) {
      case "number": {
        const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
        if (Number.isFinite(n)) values[input.field] = n;
        else errors.push(`${input.field} must be a number.`);
        break;
      }
      case "boolean":
        if (typeof raw === "boolean") values[input.field] = raw;
        else errors.push(`${input.field} must be true or false.`);
        break;
      case "choice":
        if (typeof raw === "string" && input.options?.includes(raw)) values[input.field] = raw;
        else errors.push(`${input.field} must be one of: ${(input.options ?? []).join(", ")}.`);
        break;
      default: {
        if (typeof raw !== "string" && typeof raw !== "number") {
          errors.push(`${input.field} must be text.`);
          break;
        }
        const text = String(raw).trim();
        const max = input.type === "longText" ? MAX.longText : MAX.text;
        if (text.length > max) errors.push(`${input.field} is longer than ${max} characters.`);
        else if (input.type === "email" && !EMAIL.test(text)) errors.push(`${input.field} must be an email address.`);
        else if (input.type === "url" && !/^https?:\/\/\S+$/i.test(text)) errors.push(`${input.field} must be a web address starting with http:// or https://.`);
        // eslint-disable-next-line no-control-regex
        else if (input.type !== "longText" && /[\u0000-\u001f\u007f]/.test(text)) errors.push(`${input.field} can't contain control characters.`);
        else values[input.field] = text;
      }
    }
  }
  return { values, errors };
}

/** `"Lead: {name}"` → filled text. Unknown placeholders are left out, never evaluated. */
export function fillTemplate(template: string, values: Record<string, unknown>): string {
  return template.replace(/\{(?:input\.)?([A-Za-z_][A-Za-z0-9_-]{0,63})\}/g, (_m, key: string) => {
    const v = values[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

// ── email ──────────────────────────────────────────────────────────────────

export interface DeclaredEmail {
  to: string[];
  /** An input whose value is ALSO a recipient (a confirmation), only within `allowDomains`. */
  toInput: string | null;
  allowDomains: string[];
  subject: string;
  replyTo: string | null;
  fromName: string | null;
}

export const EMAIL_LIMITS = { maxRecipients: 5, perVisitorPerMinute: 3, perDemoPerDayDefault: 50, perDemoPerDayMax: 500 } as const;

export function parseEmail(spec: Record<string, unknown>, inputs: DeclaredInput[], where: string, errors: string[]): DeclaredEmail | null {
  const to = Array.isArray(spec.to) ? spec.to.filter((t): t is string => typeof t === "string").map((t) => t.trim().toLowerCase()) : [];
  const toInput = typeof spec.toInput === "string" ? spec.toInput : null;
  if (to.length === 0 && !toInput) errors.push(`${where}: "to" lists the recipients (fixed in this file; a visitor can't change them).`);
  if (to.length > EMAIL_LIMITS.maxRecipients) errors.push(`${where}: at most ${EMAIL_LIMITS.maxRecipients} recipients.`);
  for (const t of to) if (!EMAIL.test(t)) errors.push(`${where}: "${t}" isn't an email address.`);
  const allowDomains = Array.isArray(spec.allowDomains)
    ? spec.allowDomains.filter((d): d is string => typeof d === "string").map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    : [];
  if (toInput) {
    const input = inputs.find((i) => i.field === toInput);
    if (!input || input.type !== "email") errors.push(`${where}: "toInput" names an email input.`);
    // A visitor-chosen recipient without a domain allowlist would make the demo an open relay.
    if (allowDomains.length === 0) errors.push(`${where}: "toInput" needs "allowDomains" (e.g. ["acme.com"]): a visitor may only send to those domains.`);
  }
  const subject = typeof spec.subject === "string" ? spec.subject.trim().slice(0, 200) : "";
  if (!subject) errors.push(`${where}: "subject" (it may use {input} placeholders).`);
  const replyTo = typeof spec.replyTo === "string" ? spec.replyTo : null;
  if (replyTo && inputs.find((i) => i.field === replyTo)?.type !== "email") errors.push(`${where}: "replyTo" names an email input.`);
  const fromName = typeof spec.fromName === "string" && spec.fromName.trim() ? spec.fromName.trim().replace(/[<>"\r\n]/g, "").slice(0, 60) : null;
  return { to: to.slice(0, EMAIL_LIMITS.maxRecipients), toInput, allowDomains, subject, replyTo, fromName };
}

/** The recipients one call sends to. A visitor-chosen address must be inside `allowDomains`. */
export function emailRecipients(email: DeclaredEmail, values: Record<string, unknown>): { to: string[]; error?: string } {
  const to = [...email.to];
  if (email.toInput) {
    const address = String(values[email.toInput] ?? "").toLowerCase();
    if (address) {
      const domain = address.split("@")[1] ?? "";
      if (!email.allowDomains.includes(domain)) return { to: [], error: `This form only sends to ${email.allowDomains.map((d) => `@${d}`).join(", ")} addresses.` };
      to.push(address);
    }
  }
  return { to: [...new Set(to)] };
}

// ── vendor ─────────────────────────────────────────────────────────────────

export type VendorMethod = "GET" | "POST" | "PATCH" | "PUT";

export interface DeclaredVendorCall {
  profile: VendorId;
  secret: string;
  method: VendorMethod;
  path: string;
  query: Record<string, string>;
  body: unknown;
  response: string[];
}

const PATH_SEGMENT = /^(?:[A-Za-z0-9._~-]+|:[A-Za-z_][A-Za-z0-9_]{0,63})$/;
const PARAM_VALUE = /^[A-Za-z0-9._~@+-]{1,200}$/;
const RESPONSE_PATH = /^[A-Za-z0-9_-]+(?:\[\])?(?:\.[A-Za-z0-9_-]+(?:\[\])?){0,5}$/;

/**
 * A "secret" that is a key, not a name (an AI pasting the value into the file).
 * Shell-style names can look like Stripe keys (`sk_test_…` is a valid name), so
 * the vendor shapes are refused here too.
 */
export function looksLikeKeyValue(name: string): boolean {
  return !!(liveKeyVendor(name) || vendorForKey(name) || /^(?:whsec|sk|rk|pk)_(?:test|live)?_?[A-Za-z0-9]{6,}/.test(name));
}

export function parseVendorCall(spec: Record<string, unknown>, inputs: DeclaredInput[], where: string, errors: string[]): DeclaredVendorCall | null {
  if (!isVendorId(spec.profile)) {
    errors.push(`${where}: "profile" is one of ${Object.keys(VENDOR_PROFILES).join(", ")}.`);
    return null;
  }
  const profile = VENDOR_PROFILES[spec.profile];
  const secret = typeof spec.secret === "string" ? spec.secret.trim() : "";
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(secret) || looksLikeKeyValue(secret)) errors.push(`${where}: "secret" is the NAME of an entry in the demo's .env (never the value).`);
  const method = String(spec.method ?? "GET").toUpperCase();
  if (!["GET", "POST", "PATCH", "PUT"].includes(method)) errors.push(`${where}: "method" is GET, POST, PATCH or PUT (no DELETE from a page).`);
  const path = typeof spec.path === "string" ? spec.path.trim() : "";
  const segments = path.split("/").slice(1);
  // Dot-only segments ("." / "..") are refused: URL parsing would resolve them past the prefix and denied-path checks.
  if (!path.startsWith("/") || segments.some((s) => !PATH_SEGMENT.test(s) || /^\.+$/.test(s))) {
    errors.push(`${where}: "path" is the API path, e.g. "/crm/v3/objects/contacts/:id" (:name takes an input).`);
  } else {
    if (!profile.pathPrefixes.some((p) => path.startsWith(p))) errors.push(`${where}: ${profile.label} actions may call ${profile.pathPrefixes.join(", ")} only.`);
    if (profile.deniedPaths.some((re) => re.test(path))) errors.push(`${where}: ${path} is outside what a demo may call on ${profile.label} (billing, payouts, account administration).`);
    for (const s of segments) {
      if (s.startsWith(":") && !inputs.some((i) => i.field === s.slice(1))) errors.push(`${where}: path parameter ${s} needs an input called "${s.slice(1)}".`);
    }
  }
  const query: Record<string, string> = {};
  if (spec.query !== undefined) {
    if (!spec.query || typeof spec.query !== "object" || Array.isArray(spec.query)) errors.push(`${where}: "query" maps parameter names to values or {input} placeholders.`);
    else for (const [k, v] of Object.entries(spec.query as Record<string, unknown>)) query[k] = String(v);
  }
  if (spec.body !== undefined && method === "GET") errors.push(`${where}: a GET has no "body".`);
  const response = Array.isArray(spec.response) ? spec.response.filter((r): r is string => typeof r === "string") : [];
  if (spec.response !== undefined && (!Array.isArray(spec.response) || response.length !== (spec.response as unknown[]).length)) errors.push(`${where}: "response" lists the fields the page may receive, e.g. ["id", "results[].properties.email"].`);
  for (const r of response) if (!RESPONSE_PATH.test(r)) errors.push(`${where}: response field "${r}" — dotted names, [] for lists, up to 6 levels.`);
  if (JSON.stringify(spec.body ?? null).length > VENDOR_LIMITS.requestMaxBytes) errors.push(`${where}: "body" is too large.`);
  return { profile: spec.profile, secret, method: method as VendorMethod, path, query, body: spec.body ?? null, response: response.slice(0, 40) };
}

/** The path with its :params filled. Values are restricted, so a visitor can't add segments or a query. */
export function fillVendorPath(path: string, values: Record<string, unknown>): { path?: string; error?: string } {
  const parts: string[] = [];
  for (const seg of path.split("/").slice(1)) {
    if (!seg.startsWith(":")) {
      parts.push(seg);
      continue;
    }
    const v = values[seg.slice(1)];
    const text = v === undefined || v === null ? "" : String(v);
    // "." / ".." are legal characters but dot-segments: URL parsing would climb out of the declared path.
    if (!PARAM_VALUE.test(text) || /^\.+$/.test(text)) return { error: `${seg.slice(1)} must be an id (letters, digits, . _ ~ @ + -).` };
    parts.push(encodeURIComponent(text));
  }
  return { path: `/${parts.join("/")}` };
}

/** A body template: string leaves that are exactly "{input.x}" take the typed value; other strings are filled as text. */
export function fillBodyTemplate(template: unknown, values: Record<string, unknown>, depth = 0): unknown {
  if (depth > 8) return null;
  if (typeof template === "string") {
    const whole = /^\{input\.([A-Za-z_][A-Za-z0-9_-]{0,63})\}$/.exec(template);
    if (whole) return values[whole[1]] ?? null;
    return fillTemplate(template, values);
  }
  if (Array.isArray(template)) return template.map((t) => fillBodyTemplate(t, values, depth + 1));
  if (template && typeof template === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template as Record<string, unknown>)) {
      const filled = fillBodyTemplate(v, values, depth + 1);
      if (filled !== null && filled !== "") out[k] = filled;
    }
    return out;
  }
  return template;
}

/** Stripe's form encoding: nested objects and arrays as `a[b][0]=c`. */
export function formEncode(value: unknown, prefix = "", out: URLSearchParams = new URLSearchParams()): URLSearchParams {
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) {
    value.forEach((v, i) => formEncode(v, `${prefix}[${i}]`, out));
  } else if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) formEncode(v, prefix ? `${prefix}[${k}]` : k, out);
  } else {
    out.append(prefix, String(value));
  }
  return out;
}

/** Keep only the declared response fields. Everything else — and every vendor header — is dropped. */
export function pickResponse(json: unknown, paths: string[]): unknown {
  if (paths.length === 0) return {};
  const out: Record<string, unknown> = {};
  for (const path of paths) setPicked(out, json, path.split("."));
  return out;
}

function setPicked(target: Record<string, unknown>, source: unknown, parts: string[]): void {
  if (!source || typeof source !== "object" || parts.length === 0) return;
  const [head, ...rest] = parts;
  const isList = head.endsWith("[]");
  const key = isList ? head.slice(0, -2) : head;
  const value = (source as Record<string, unknown>)[key];
  if (value === undefined) return;
  if (isList) {
    if (!Array.isArray(value)) return;
    const existing = Array.isArray(target[key]) ? (target[key] as Array<Record<string, unknown>>) : [];
    const items = value.slice(0, 100).map((item, i) => {
      if (rest.length === 0) return scalar(item);
      const slot = existing[i] && typeof existing[i] === "object" ? existing[i] : {};
      setPicked(slot as Record<string, unknown>, item, rest);
      return slot;
    });
    target[key] = items;
    return;
  }
  if (rest.length === 0) {
    target[key] = scalar(value);
    return;
  }
  const slot = target[key] && typeof target[key] === "object" && !Array.isArray(target[key]) ? (target[key] as Record<string, unknown>) : {};
  setPicked(slot, value, rest);
  target[key] = slot;
}

/** A picked leaf is a scalar: an object or list at a leaf path is dropped, never passed through whole. */
function scalar(value: unknown): unknown {
  return value === null || ["string", "number", "boolean"].includes(typeof value) ? value : null;
}

/** Scrub a vendor's error text of the secret before it is logged (error bodies can echo a token). */
export function scrubSecret(text: string, secret: string): string {
  let out = text.slice(0, 500);
  if (secret && secret.length >= 6) out = out.split(secret).join("[secret]");
  return out.replace(/\b(sk|rk|pk)_(test|live)_[A-Za-z0-9]{6,}/g, "[key]").replace(/\bpat-[a-z0-9]+-[0-9a-f-]{8,}/g, "[key]");
}

// ── inbound hooks ──────────────────────────────────────────────────────────

/** Per-demo verifiers. HubSpot and Intercom sign per APP, so they arrive through the vendor receivers (V6). */
export type HookVerifier = "stripe" | "calendly" | "zendesk" | "shared-header" | "hubspot-v3" | "intercom-sha1";
export const PER_DEMO_VERIFIERS: readonly HookVerifier[] = ["stripe", "calendly", "zendesk", "shared-header"];
export const PER_APP_VERIFIERS: readonly HookVerifier[] = ["hubspot-v3", "intercom-sha1"];
export const DG_HOOKS_PREFIX = "/_dg/hooks/";

export interface DeclaredHook {
  name: string;
  verifier: HookVerifier;
  /** The .env entry name of the signing secret (per-demo verifiers), or of the vendor key whose pinned account routes app events here (per-app). */
  secret: string;
  /** shared-header: which header carries the secret. */
  header: string | null;
  database: string | null;
  /** Column name → dotted path into the event JSON. */
  fields: Array<{ column: string; path: string }>;
  workflow: string | null;
}

export interface ResolvedHook {
  name: string;
  verifier: HookVerifier;
  secret: string;
  header: string | null;
  databaseId: string | null;
  columns: Array<{ columnKey: string; columnName: string; type: string; path: string }>;
  workflowId: string | null;
}

export function parseHooks(raw: unknown, errors: string[]): DeclaredHook[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.push(`"hooks" maps a hook name to { "verifier", "secret", and a "database" or "workflow" }.`);
    return [];
  }
  const out: DeclaredHook[] = [];
  for (const [name, value] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    const where = `Hook "${name}"`;
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) {
      errors.push(`${where}: names use lowercase letters, digits and hyphens.`);
      continue;
    }
    const spec = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    if (!spec) {
      errors.push(`${where}: must be an object.`);
      continue;
    }
    const verifier = spec.verifier as HookVerifier;
    if (![...PER_DEMO_VERIFIERS, ...PER_APP_VERIFIERS].includes(verifier)) {
      errors.push(`${where}: "verifier" is one of ${[...PER_DEMO_VERIFIERS, ...PER_APP_VERIFIERS].join(", ")} — a hook with no signature check can't be saved.`);
      continue;
    }
    const secret = typeof spec.secret === "string" ? spec.secret.trim() : "";
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(secret) || looksLikeKeyValue(secret)) errors.push(`${where}: "secret" is the NAME of the .env entry holding the signing secret${PER_APP_VERIFIERS.includes(verifier) ? " (for HubSpot / Intercom: the API key whose account the events come from)" : ""}.`);
    const header = typeof spec.header === "string" ? spec.header.trim().toLowerCase() : null;
    if (verifier === "shared-header" && (!header || !/^[a-z0-9-]{1,64}$/.test(header))) errors.push(`${where}: shared-header needs "header", the header the sender puts the secret in.`);
    const database = typeof spec.database === "string" && spec.database.trim() ? spec.database.trim() : null;
    const workflow = typeof spec.workflow === "string" && spec.workflow.trim() ? spec.workflow.trim() : null;
    if (!database === !workflow) errors.push(`${where}: give a "database" (rows) or a "workflow" (runs), not both.`);
    const fields: Array<{ column: string; path: string }> = [];
    if (database) {
      const rawFields = spec.fields;
      if (!rawFields || typeof rawFields !== "object" || Array.isArray(rawFields)) errors.push(`${where}: "fields" maps each column to a path in the event, e.g. { "Event": "type" }.`);
      else
        for (const [column, path] of Object.entries(rawFields as Record<string, unknown>)) {
          if (typeof path !== "string" || !RESPONSE_PATH.test(path) || path.includes("[]")) errors.push(`${where}: field "${column}" — a dotted path into the event.`);
          else fields.push({ column, path });
        }
    }
    for (const key of Object.keys(spec)) {
      if (!["verifier", "secret", "header", "database", "fields", "workflow"].includes(key)) errors.push(`${where}: unknown setting "${key}".`);
    }
    out.push({ name, verifier, secret, header, database, fields: fields.slice(0, 30), workflow });
  }
  return out;
}

/** A dotted path's scalar value in an event. */
export function readEventPath(event: unknown, path: string): unknown {
  let cur: unknown = event;
  for (const part of path.split(".")) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return scalar(cur);
}
