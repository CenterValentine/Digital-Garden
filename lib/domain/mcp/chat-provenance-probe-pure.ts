/**
 * P4-0 probe — what do AI clients really send us on an MCP call?
 * (CHAT-PROVENANCE-PLAN, step P4-0; temporary — delete once P4-1 lands and the
 * real stamp reads the fields this spike settles.)
 *
 * PURE: no logger, no env, no I/O, so `scripts/chat-provenance-probe-smoke.ts`
 * can pin it. The effectful half is `chat-provenance-probe.ts`.
 *
 * What it records, per JSON-RPC request: the method, the tool NAME, the client
 * name/version (initialize only), the key PATHS of `params._meta` and of the
 * request headers, each leaf's KIND (id / url / str<n> / num / bool / …), and a
 * 6-character sha256 prefix of every id-looking leaf. That is enough to answer
 * "is this value stable inside a chat, different across chats, and equal to the
 * id in the chat's own address?" without storing a single real identifier.
 *
 * What it NEVER records: tool arguments (note bodies), any raw value of an
 * id-looking leaf, `authorization` / cookie / client-IP headers (not even
 * hashed). `scripts/chat-provenance-probe-smoke.ts` plants canaries to prove it.
 */

import { createHash } from "node:crypto";

export interface ProbeSummary {
  method: string;
  /** Tool name for `tools/call`, else "". */
  tool: string;
  /** `name@version` from `initialize`, else "". */
  client: string;
  /** `mcp-protocol-version` header, else "". */
  proto: string;
  /** User-agent, first 80 characters (a client label, not an identifier). */
  ua: string;
  /** Names of the headers that are not boring transport noise, comma-joined. */
  hdrNames: string;
  /** `name=hash` for id-looking header values, `;`-joined. */
  hdrIds: string;
  /** `path=kind` for every `_meta` leaf, `;`-joined. */
  metaPaths: string;
  /** `path=hash` for id-looking `_meta` leaves, `;`-joined. */
  metaIds: string;
  /** True when any list was cut to fit the logger's 256-character attribute cap. */
  truncated: boolean;
}

export const PROBE_ENV_FLAG = "CHAT_PROVENANCE_PROBE";

/** Methods that carry nothing worth a log line. */
const SKIPPED_METHOD = /^(notifications\/|ping$)/;

/** Transport noise: names are not listed, values are never read. */
const BORING_HEADER =
  /^(host|accept(-.*)?|content-(type|length|encoding)|connection|user-agent|cache-control|pragma|origin|referer|sec-.*|x-forwarded-.*|x-vercel-.*|x-real-ip|forwarded|via|cdn-loop|cf-.*|x-middleware-.*|x-matched-path|x-invoke-.*|traceparent|tracestate|baggage|mcp-protocol-version)$/i;

/** Never inspected: not read, not hashed, not listed. */
const DENIED_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie)$/i;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}([T ].*)?$/;
const VERSION_LIKE = /^\d+(\.\d+)+([-+].*)?$/;
const URL_LIKE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)(.*)$/i;
const MAX_DEPTH = 4;
const MAX_KEYS = 40;
const ATTR_CAP = 250;

export function hashPrefix(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 6);
}

/** A value that plausibly identifies something (a session, thread, turn, chat). */
export function looksLikeId(value: string): boolean {
  if (UUID.test(value)) return true;
  // Dates and version numbers carry digits but identify nothing.
  if (DATE_LIKE.test(value) || VERSION_LIKE.test(value)) return false;
  if (value.length < 10 || value.length > 160) return false;
  // `/ . : = +` are allowed: vendors prefix ids ("v1/sess_…") or encode them.
  if (!/^[A-Za-z0-9_\-/.:=+]+$/.test(value)) return false;
  return (value.match(/\d/g) ?? []).length >= 3;
}

interface Collected {
  kinds: string[];
  ids: string[];
}

function walk(value: unknown, path: string, out: Collected, depth: number): void {
  if (value === null) {
    out.kinds.push(`${path}=null`);
    return;
  }
  if (typeof value === "number") {
    out.kinds.push(`${path}=num`);
    return;
  }
  if (typeof value === "boolean") {
    out.kinds.push(`${path}=bool`);
    return;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    // JSON carried inside a string (Codex's turn metadata may be one): look inside.
    if (depth < MAX_DEPTH && trimmed.length <= 4000 && /^[[{]/.test(trimmed)) {
      try {
        walk(JSON.parse(trimmed) as unknown, path, out, depth + 1);
        return;
      } catch {
        /* not JSON after all — fall through to the string rules */
      }
    }
    const url = URL_LIKE.exec(trimmed);
    if (url) {
      out.kinds.push(`${path}=url(${url[1]}://${url[2]})`);
      url[3]
        .split(/[/?#&=]/)
        .filter(looksLikeId)
        .forEach((seg, i) => out.ids.push(`${path}#${i}=${hashPrefix(seg)}`));
      return;
    }
    if (looksLikeId(trimmed)) {
      out.kinds.push(`${path}=id`);
      out.ids.push(`${path}=${hashPrefix(trimmed)}`);
      return;
    }
    out.kinds.push(`${path}=str${trimmed.length}`);
    return;
  }
  if (depth >= MAX_DEPTH) {
    out.kinds.push(`${path}=deep`);
    return;
  }
  if (Array.isArray(value)) {
    out.kinds.push(`${path}=arr${value.length}`);
    value.slice(0, 3).forEach((item, i) => walk(item, `${path}[${i}]`, out, depth + 1));
    return;
  }
  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, MAX_KEYS)) {
      walk(item, path ? `${path}.${key}` : key, out, depth + 1);
    }
  }
}

function joinCapped(parts: string[], flag: { truncated: boolean }): string {
  let joined = "";
  for (const part of parts) {
    const next = joined ? `${joined};${part}` : part;
    if (next.length > ATTR_CAP) {
      flag.truncated = true;
      break;
    }
    joined = next;
  }
  return joined;
}

function headerEntries(headers: Headers | Record<string, string>): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  if (typeof (headers as Headers).forEach === "function" && typeof (headers as Headers).get === "function") {
    (headers as Headers).forEach((v, k) => entries.push([k.toLowerCase(), v]));
  } else {
    for (const [k, v] of Object.entries(headers as Record<string, string>)) entries.push([k.toLowerCase(), String(v)]);
  }
  return entries;
}

function summarizeMessage(
  message: unknown,
  headers: Array<[string, string]>,
): ProbeSummary | null {
  if (!message || typeof message !== "object") return null;
  const m = message as { method?: unknown; params?: unknown };
  const method = typeof m.method === "string" ? m.method : "";
  if (!method || SKIPPED_METHOD.test(method)) return null;
  const params = m.params && typeof m.params === "object" ? (m.params as Record<string, unknown>) : {};

  const flag = { truncated: false };

  // Body: ONLY `_meta`. `arguments` (note content) is never read.
  const meta: Collected = { kinds: [], ids: [] };
  if (params._meta !== undefined) walk(params._meta, "", meta, 0);
  const metaKinds = meta.kinds.map((k) => k.replace(/^\./, ""));
  const metaIds = meta.ids.map((k) => k.replace(/^\./, ""));

  // Headers: names of the non-boring ones; values only where they could be an id.
  const hdrNames: string[] = [];
  const hdr: Collected = { kinds: [], ids: [] };
  let ua = "";
  let proto = "";
  for (const [name, raw] of headers) {
    if (name === "user-agent") ua = raw.slice(0, 80);
    if (name === "mcp-protocol-version") proto = raw.slice(0, 20);
    // Denied headers are skipped before anything else: not read, not hashed,
    // not even listed by name.
    if (DENIED_HEADER.test(name) || BORING_HEADER.test(name)) continue;
    hdrNames.push(name);
    walk(raw, name, hdr, 1);
  }

  let tool = "";
  let client = "";
  if (method === "tools/call" && typeof params.name === "string") tool = params.name.slice(0, 60);
  if (method === "initialize") {
    const info = params.clientInfo as { name?: unknown; version?: unknown } | undefined;
    if (info && typeof info.name === "string") {
      client = `${info.name.slice(0, 40)}@${typeof info.version === "string" ? info.version.slice(0, 20) : ""}`;
    }
  }

  return {
    method: method.slice(0, 40),
    tool,
    client,
    proto,
    ua,
    hdrNames: joinCapped(hdrNames, flag),
    hdrIds: joinCapped(hdr.ids, flag),
    metaPaths: joinCapped(metaKinds, flag),
    metaIds: joinCapped(metaIds, flag),
    truncated: flag.truncated,
  };
}

/**
 * One summary per JSON-RPC request in `body` (a single message or a batch).
 * Never throws; a malformed body yields no summaries.
 */
export function summarizeProbe(input: {
  headers: Headers | Record<string, string>;
  body: unknown;
}): ProbeSummary[] {
  try {
    const headers = headerEntries(input.headers);
    const messages = Array.isArray(input.body) ? input.body.slice(0, 5) : [input.body];
    return messages
      .map((message) => summarizeMessage(message, headers))
      .filter((summary): summary is ProbeSummary => summary !== null);
  } catch {
    return [];
  }
}
