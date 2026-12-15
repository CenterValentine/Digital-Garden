/**
 * D12 (N8N-FOR-USERS-PLAN §0): the ONLY path from an n8n workflow's JSON to
 * anyone but its owner. Pure: no env, no Prisma, so the canary gate
 * (`pnpm n8n:share:check`) loads it directly.
 *
 * Allowlist, never denylist. The output is BUILT field by field from what is
 * listed here as safe; nothing from the input is spread or passed through by
 * reference. A field n8n adds tomorrow is therefore dropped, not leaked:
 * the projection fails closed.
 *
 *   structure (default) — node types, names, layout, connections, sticky
 *     notes, and credentials by TYPE only. No parameters at all.
 *   settings (opt-in)   — adds each node's parameters and notes, passed
 *     through `cleanValue`: trigger addresses replaced, secret-looking values,
 *     the garden's own addresses, private-network addresses, emails, ids and
 *     `$env` names hidden, Code bodies withheld.
 *
 * Never shared at either level: pinData, staticData, meta, tags, settings
 * (workflow-level), ids, versionId, webhookId, credential ids and names,
 * owner / project info, executions.
 */
import { createHash } from "node:crypto";

import { GARDEN_APEXES } from "../n8n-access/hosts";

export type ShareLevel = "structure" | "settings";
/** `run` is the D13 stub: in the type so the share model needs no migration later. */
export type ShareMode = "view" | "run";

export const SHARE_LEVELS: readonly ShareLevel[] = ["structure", "settings"];

export const HIDDEN = "‹hidden›";
export const GARDEN_ADDRESS = "‹garden address›";
export const PRIVATE_ADDRESS = "‹private address›";
export const TRIGGER_ADDRESS = "‹trigger address›";
export const EMAIL = "‹email›";

export interface SharedFlowNote {
  content: string;
  width: number | null;
  height: number | null;
  color: number | null;
}

export interface SharedFlowNode {
  /** "n1", "n2"… n8n's own node ids are never shared. */
  id: string;
  name: string;
  type: string;
  typeVersion: number | null;
  position: [number, number];
  disabled: boolean;
  kind: "trigger" | "step" | "note";
  /** "trigger" = the garden's Run trigger; "callback" = a step that reports back to the garden. */
  gardenRole: "trigger" | "callback" | null;
  /** Credential TYPES only (e.g. "httpHeaderAuth"); never ids or names. */
  credentialTypes: string[];
  /** Sticky notes only (both levels): the cleaned note text. */
  note: SharedFlowNote | null;
  /** Settings level only: cleaned parameters. Null at structure level. */
  parameters: Record<string, unknown> | null;
  /** Settings level only: the node's own cleaned note. */
  notes: string | null;
}

export interface SharedFlowEdge {
  from: string;
  to: string;
  output: number;
  input: number;
  type: string;
}

export interface SharedFlowProjection {
  format: "n8n-share@1";
  level: ShareLevel;
  name: string;
  nodes: SharedFlowNode[];
  edges: SharedFlowEdge[];
  /** How many values the cleaner hid or replaced, so the owner's review can say so. */
  hiddenCount: number;
}

export interface ProjectionContext {
  /** The garden's trigger path for this flow (meta.webhookPath). */
  webhookPath?: string;
  /** The garden callback credential's id (meta.credentialId). */
  credentialId?: string;
  /** More hosts that are the garden's own (e.g. the n8n REST host from config). */
  ownHosts?: string[];
}

// ── limits ─────────────────────────────────────────────────────────────────

const MAX_NODES = 500;
const MAX_EDGES = 2000;
const MAX_DEPTH = 12;
const MAX_ARRAY = 200;
const MAX_KEYS = 200;
const MAX_STRING = 4000;
const MAX_NAME = 200;

/** Legacy garden domain: still the garden's own, though no longer served. */
const LEGACY_APEXES = ["notetrellis.com"];

const STICKY_TYPE = "n8n-nodes-base.stickyNote";

/** Parameter keys whose value is program text: withheld whole, never scrubbed. */
const CODE_KEYS = new Set(["jscode", "pythoncode", "functioncode", "code", "command", "sqlquery"]);
/** `path` is an address on a trigger node; these are addresses on ANY node (Wait's resume URL…). */
const ADDRESS_KEYS = new Set(["webhooksuffix", "webhookid"]);

// ── secret detection ────────────────────────────────────────────────────────

function normKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Does this key name a secret? Deliberately broad: a false positive hides a
 * harmless value (e.g. `primaryKey`), a false negative leaks a real one.
 */
export function isSecretKey(key: string): boolean {
  const k = normKey(key);
  if (!k) return false;
  return (
    /pass|pwd|secret|token|apikey|accesskey|privatekey|auth|cookie|session|signature|credential|bearer|otp|salt|jwt|cert|dsn/.test(k) ||
    k === "key" ||
    k.endsWith("key") ||
    k.startsWith("key") ||
    k === "sig" ||
    k === "pin"
  );
}

/** A token-shaped run that is probably a key: long, and mixes letters with digits. */
function looksLikeToken(s: string, minLen: number): boolean {
  if (s.length < minLen) return false;
  const letters = (s.match(/[A-Za-z]/g) ?? []).length;
  const digits = (s.match(/[0-9]/g) ?? []).length;
  if (/^[0-9a-f]+$/i.test(s) && s.length >= 32) return true; // hex digests, keys
  if (letters >= 4 && digits >= 4) return true;
  if (s.length >= 32 && /[a-z]/.test(s) && /[A-Z]/.test(s) && digits >= 1) return true;
  return false;
}

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g;
const PEM_RE = /-----BEGIN [A-Z ]+-----[\s\S]*?(-----END [A-Z ]+-----|$)/g;
const AUTH_SCHEME_RE = /\b(Bearer|Basic|Token|Digest|Bot)\s+[A-Za-z0-9._~+/=:-]{4,}/gi;
/** Vendor key prefixes that are secrets however short the rest is. */
const PREFIXED_RE =
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{6,}|\bsk-[A-Za-z0-9_-]{10,}|\bgh[pousr]_[A-Za-z0-9]{10,}|\bgithub_pat_[A-Za-z0-9_]{10,}|\bxox[abposr]-[A-Za-z0-9-]{8,}|\bAKIA[0-9A-Z]{12,}|\bAIza[0-9A-Za-z_-]{20,}|\bcfast_[A-Za-z0-9_]{8,}|\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{6,}|\bnpm_[A-Za-z0-9]{20,}|\bglpat-[A-Za-z0-9_-]{10,}/g;
const ENV_RE = /\$(env|vars|secrets)((?:\s*\.\s*[A-Za-z_$][\w$]*)+|\s*\[\s*(["'`])[^"'`]*\3\s*\])/g;
const PROCESS_ENV_RE = /\bprocess\s*\.\s*env\s*(\.\s*[A-Za-z_$][\w$]*|\[\s*(["'`])[^"'`]*\2\s*\])/g;
/** `key: value`, `"key": "value"`, `key=value` where the key names a secret. */
const KV_RE = /(["']?)([A-Za-z][\w-]{1,40})\1(\s*[:=]\s*)(["']?)([^\s"',;&}]+)\4/g;
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi;
const PRIVATE_IP_RE =
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})(?::\d+)?\b/g;
const LOCAL_NAME_RE = /\b(?:localhost|host\.docker\.internal|homeserver|[a-z0-9-]+\.(?:local|lan|internal|home\.arpa))(?::\d+)?\b/gi;
/** A bare address in prose takes its path with it: `host/webhook/abc` is one address. */
const TAIL = String.raw`(?:[/?#][^\s"'<>\x60]*)?`;
const PRIVATE_IP_TEXT_RE = new RegExp(PRIVATE_IP_RE.source + TAIL, "g");
const LOCAL_NAME_TEXT_RE = new RegExp(LOCAL_NAME_RE.source + TAIL, "gi");

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

class Cleaner {
  hidden = 0;
  private readonly ownHostRe: RegExp;
  private readonly ownHostTextRe: RegExp;
  private readonly webhookPath: string;

  constructor(ctx: ProjectionContext) {
    const hosts = [...GARDEN_APEXES, ...LEGACY_APEXES, ...(ctx.ownHosts ?? [])]
      .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[:/].*$/, ""))
      .filter((h) => /^[a-z0-9.-]+$/.test(h));
    // Any subdomain of an own host, e.g. n8n.thinketh.is, app.davidvalentine.org.
    this.ownHostRe = new RegExp(`\\b(?:[a-z0-9-]+\\.)*(?:${hosts.map(escapeRe).join("|")})(?::\\d+)?\\b`, "gi");
    this.ownHostTextRe = new RegExp(this.ownHostRe.source + TAIL, "gi");
    this.webhookPath = (ctx.webhookPath ?? "").trim();
  }

  private hide<T>(value: T): T {
    this.hidden += 1;
    return value;
  }

  isOwnHost(host: string): boolean {
    this.ownHostRe.lastIndex = 0;
    const h = host.toLowerCase();
    const m = h.match(this.ownHostRe);
    return Boolean(m && m[0] === h);
  }

  private cleanUrl(url: string): string {
    const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/i.exec(url);
    if (!m) return this.hide(HIDDEN);
    const [, scheme, authorityRaw, restRaw] = m;
    let authority = authorityRaw;
    if (authority.includes("@")) {
      authority = authority.slice(authority.lastIndexOf("@") + 1);
      this.hide(null);
    }
    const host = authority.replace(/:\d+$/, "").toLowerCase();
    if (this.isOwnHost(host)) return this.hide(GARDEN_ADDRESS);
    PRIVATE_IP_RE.lastIndex = 0;
    LOCAL_NAME_RE.lastIndex = 0;
    if (PRIVATE_IP_RE.test(authority) || LOCAL_NAME_RE.test(authority)) {
      PRIVATE_IP_RE.lastIndex = 0;
      LOCAL_NAME_RE.lastIndex = 0;
      return this.hide(PRIVATE_ADDRESS);
    }
    PRIVATE_IP_RE.lastIndex = 0;
    LOCAL_NAME_RE.lastIndex = 0;

    const hashAt = restRaw.indexOf("#");
    const beforeHash = hashAt >= 0 ? restRaw.slice(0, hashAt) : restRaw;
    const fragment = hashAt >= 0 ? restRaw.slice(hashAt + 1) : "";
    const qAt = beforeHash.indexOf("?");
    const path = qAt >= 0 ? beforeHash.slice(0, qAt) : beforeHash;
    const query = qAt >= 0 ? beforeHash.slice(qAt + 1) : "";

    const cleanPath = path
      .split("/")
      .map((seg) => {
        if (!seg || seg.includes("{{")) return seg;
        const bare = decodeSafe(seg);
        if (looksLikeToken(bare, 16) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(bare)) return this.hide(HIDDEN);
        if (/^bot\d+:/i.test(bare)) return this.hide(HIDDEN);
        return seg;
      })
      .join("/");
    const cleanPairs = (s: string): string =>
      s
        .split("&")
        .map((pair) => {
          if (!pair) return pair;
          const eq = pair.indexOf("=");
          const key = eq >= 0 ? pair.slice(0, eq) : pair;
          const value = eq >= 0 ? pair.slice(eq + 1) : "";
          if (!value || value.includes("{{")) return pair;
          if (isSecretKey(decodeSafe(key)) || looksLikeToken(decodeSafe(value), 16)) return `${key}=${this.hide(HIDDEN)}`;
          return pair;
        })
        .join("&");
    let out = `${scheme}${authority}${cleanPath}`;
    if (query) out += `?${cleanPairs(query)}`;
    if (fragment) out += `#${cleanPairs(fragment)}`;
    return out;
  }

  /** Scrub one string. Order matters: whole-structure patterns before token shapes. */
  cleanString(input: string, maxLen = MAX_STRING): string {
    let s = input;
    if (s.length > maxLen) s = `${s.slice(0, maxLen)}…`;

    if (this.webhookPath && this.webhookPath.length >= 4 && s.includes(this.webhookPath)) {
      s = s.split(this.webhookPath).join(this.hide(TRIGGER_ADDRESS));
    }
    s = s.replace(PEM_RE, () => this.hide(HIDDEN));
    s = s.replace(URL_RE, (url) => this.cleanUrl(url));
    s = s.replace(this.ownHostTextRe, () => this.hide(GARDEN_ADDRESS));
    s = s.replace(PRIVATE_IP_TEXT_RE, () => this.hide(PRIVATE_ADDRESS));
    s = s.replace(LOCAL_NAME_TEXT_RE, () => this.hide(PRIVATE_ADDRESS));
    s = s.replace(EMAIL_RE, () => this.hide(EMAIL));
    s = s.replace(JWT_RE, () => this.hide(HIDDEN));
    s = s.replace(AUTH_SCHEME_RE, (_m, scheme: string) => `${scheme} ${this.hide(HIDDEN)}`);
    s = s.replace(PREFIXED_RE, () => this.hide(HIDDEN));
    s = s.replace(ENV_RE, (_m, kind: string) => `$${kind}.${this.hide(HIDDEN)}`);
    s = s.replace(PROCESS_ENV_RE, () => `process.env.${this.hide(HIDDEN)}`);
    s = s.replace(KV_RE, (m, q1: string, key: string, sep: string, q2: string, value: string) => {
      if (!isSecretKey(key) || value === HIDDEN || value.startsWith("‹")) return m;
      return `${q1}${key}${q1}${sep}${q2}${this.hide(HIDDEN)}${q2}`;
    });
    s = s.replace(UUID_RE, () => this.hide(HIDDEN));
    s = s.replace(/[A-Za-z0-9_+=-]{20,}/g, (tok) => (looksLikeToken(tok, 20) ? this.hide(HIDDEN) : tok));
    return s;
  }

  /** A display name (workflow or node): scrubbed, single line, capped. */
  cleanName(value: unknown, fallback: string): string {
    if (typeof value !== "string" || !value.trim()) return fallback;
    const cleaned = this.cleanString(value.replace(/\s+/g, " ").trim(), MAX_NAME);
    return cleaned || fallback;
  }

  /**
   * Settings-level parameters. Builds a fresh value; keys must be plain
   * identifiers; secret keys hide their whole value (object or not).
   */
  cleanValue(value: unknown, key: string, depth: number, isTrigger: boolean): unknown {
    if (value === null || value === undefined) return null;
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const nk = normKey(key);
    if (CODE_KEYS.has(nk) && typeof value === "string") {
      const lines = value.split("\n").length;
      return this.hide(`‹code not shared: ${lines} line${lines === 1 ? "" : "s"}›`);
    }
    if ((isTrigger && nk === "path") || ADDRESS_KEYS.has(nk)) return this.hide(TRIGGER_ADDRESS);
    if (isSecretKey(key)) {
      if (typeof value === "string" && value === "") return "";
      return this.hide(HIDDEN);
    }
    if (typeof value === "string") return this.cleanString(value);
    if (depth >= MAX_DEPTH) return this.hide(HIDDEN);
    if (Array.isArray(value)) {
      const out = value.slice(0, MAX_ARRAY).map((item) => this.cleanValue(item, key, depth + 1, isTrigger));
      if (value.length > MAX_ARRAY) out.push(`‹${value.length - MAX_ARRAY} more›`);
      return out;
    }
    if (typeof value === "object") {
      const src = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      // n8n name/value lists (headers, query, body, Set assignments): the
      // NAME decides whether the VALUE is a secret.
      const pairName = typeof src.name === "string" ? src.name : typeof src.key === "string" ? src.key : null;
      const secretPair = pairName !== null && isSecretKey(pairName);
      let kept = 0;
      for (const k of Object.keys(src)) {
        if (kept >= MAX_KEYS) break;
        if (!/^[A-Za-z_$][\w$ .-]{0,63}$/.test(k) || looksLikeToken(k, 16)) {
          this.hide(null);
          continue;
        }
        if (secretPair && (k === "value" || k === "values")) {
          out[k] = src[k] === "" ? "" : this.hide(HIDDEN);
        } else {
          out[k] = this.cleanValue(src[k], k, depth + 1, isTrigger);
        }
        kept += 1;
      }
      return out;
    }
    return this.hide(HIDDEN);
  }
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nodeKind(type: string): SharedFlowNode["kind"] {
  if (type === STICKY_TYPE) return "note";
  const last = type.split(".").pop() ?? "";
  return /trigger$/i.test(last) || /^webhook$/i.test(last) ? "trigger" : "step";
}

/**
 * Project an n8n workflow for someone other than its owner. `raw` may be the
 * full n8n response: only `name`, `nodes` and `connections` are ever read.
 */
export function projectWorkflowForSharing(
  raw: Record<string, unknown>,
  level: ShareLevel,
  ctx: ProjectionContext = {},
): SharedFlowProjection {
  const cleaner = new Cleaner(ctx);
  const withSettings = level === "settings";
  const rawNodes = Array.isArray(raw.nodes) ? (raw.nodes as unknown[]).slice(0, MAX_NODES) : [];

  const idByName = new Map<string, string>();
  const nodes: SharedFlowNode[] = [];
  rawNodes.forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return;
    const node = entry as Record<string, unknown>;
    const id = `n${index + 1}`;
    const rawType = typeof node.type === "string" ? node.type : "";
    const type = /^[@A-Za-z0-9_./-]{1,120}$/.test(rawType) ? rawType : "unknown";
    const kind = nodeKind(type);
    if (typeof node.name === "string") idByName.set(node.name, id);

    const credentialTypes: string[] = [];
    let callback = false;
    if (node.credentials && typeof node.credentials === "object" && !Array.isArray(node.credentials)) {
      for (const [credType, ref] of Object.entries(node.credentials as Record<string, unknown>)) {
        if (/^[A-Za-z0-9_]{1,64}$/.test(credType)) credentialTypes.push(credType);
        const refId = ref && typeof ref === "object" ? (ref as Record<string, unknown>).id : undefined;
        if (ctx.credentialId && refId === ctx.credentialId) callback = true;
      }
    }
    const params = node.parameters && typeof node.parameters === "object" && !Array.isArray(node.parameters)
      ? (node.parameters as Record<string, unknown>)
      : {};
    const gardenTrigger = kind === "trigger" && Boolean(ctx.webhookPath) && params.path === ctx.webhookPath;

    const pos = Array.isArray(node.position) ? (node.position as unknown[]) : [];
    const note: SharedFlowNote | null =
      kind === "note"
        ? {
            content: typeof params.content === "string" ? cleaner.cleanString(params.content) : "",
            width: num(params.width),
            height: num(params.height),
            color: num(params.color),
          }
        : null;

    nodes.push({
      id,
      name: cleaner.cleanName(node.name, `Step ${index + 1}`),
      type,
      typeVersion: num(node.typeVersion),
      position: [Math.round(num(pos[0]) ?? 0), Math.round(num(pos[1]) ?? 0)],
      disabled: node.disabled === true,
      kind,
      gardenRole: gardenTrigger ? "trigger" : callback ? "callback" : null,
      credentialTypes: credentialTypes.sort(),
      note,
      parameters:
        withSettings && kind !== "note"
          ? (cleaner.cleanValue(params, "parameters", 0, kind === "trigger") as Record<string, unknown>)
          : null,
      notes: withSettings && typeof node.notes === "string" && node.notes.trim() ? cleaner.cleanString(node.notes) : null,
    });
  });

  const edges: SharedFlowEdge[] = [];
  const connections = raw.connections && typeof raw.connections === "object" ? (raw.connections as Record<string, unknown>) : {};
  for (const [sourceName, byType] of Object.entries(connections)) {
    const from = idByName.get(sourceName);
    if (!from || !byType || typeof byType !== "object") continue;
    for (const [type, outputs] of Object.entries(byType as Record<string, unknown>)) {
      if (!/^[A-Za-z_]{1,40}$/.test(type) || !Array.isArray(outputs)) continue;
      outputs.forEach((targets, output) => {
        if (!Array.isArray(targets)) return;
        for (const target of targets) {
          if (edges.length >= MAX_EDGES) return;
          if (!target || typeof target !== "object") continue;
          const t = target as Record<string, unknown>;
          const to = typeof t.node === "string" ? idByName.get(t.node) : undefined;
          if (!to) continue;
          edges.push({ from, to, output, input: num(t.index) ?? 0, type });
        }
      });
    }
  }

  return {
    format: "n8n-share@1",
    level: withSettings ? "settings" : "structure",
    name: cleaner.cleanName(raw.name, "Untitled flow"),
    nodes,
    edges,
    hiddenCount: cleaner.hidden,
  };
}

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

/**
 * Hash of exactly what the owner reviewed. A share is created only when the
 * server's fresh projection hashes the same, so the stored snapshot IS the
 * reviewed one.
 */
export function shareProjectionHash(projection: SharedFlowProjection): string {
  return createHash("sha256").update(stable(projection)).digest("hex").slice(0, 32);
}

/** Short plain-text outline of a projection (for MCP and previews). */
export function outlineSharedFlow(p: SharedFlowProjection): string {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const lines = [`"${p.name}" (${p.level === "settings" ? "structure + settings" : "structure only"}, ${p.nodes.length} nodes)`];
  for (const n of p.nodes) {
    if (n.kind === "note") continue;
    const outs = p.edges.filter((e) => e.from === n.id).map((e) => byId.get(e.to)?.name ?? e.to);
    const creds = n.credentialTypes.length ? ` [uses ${n.credentialTypes.join(", ")}]` : "";
    lines.push(`- ${n.name} (${n.type})${n.disabled ? " (disabled)" : ""}${creds}${outs.length ? ` → ${outs.join(", ")}` : ""}`);
  }
  const notes = p.nodes.filter((n) => n.kind === "note" && n.note?.content);
  if (notes.length) lines.push(`Notes: ${notes.length}`);
  if (p.hiddenCount) lines.push(`${p.hiddenCount} value${p.hiddenCount === 1 ? " was" : "s were"} hidden.`);
  return lines.join("\n");
}
