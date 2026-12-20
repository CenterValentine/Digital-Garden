/**
 * Chat-provenance gate (CHAT-PROVENANCE-PLAN, P4-1 skeleton → P4-3 full gate).
 *
 * The garden remembers which AI chat wrote a note, so the owner can get back to
 * it. That link must exist for the owner and for no one else: not on a published
 * page, a shared view, an export, an AI read, a search result or a log. Nothing
 * in tsc or eslint knows that, so two layers pin it:
 *
 *   A. ISOLATION (static). The table (`ContentChatLink`, back-relation
 *      `chatLinks`) and the module `lib/domain/chat-provenance/**` may be named
 *      only by the short lists below. A leak needs a deliberate join, and a
 *      deliberate join in an unlisted file fails the build. Add a file to a list
 *      HERE when you add a reader, and say why in the PR.
 *
 *   B. IDENTITY RULES (pure fixtures). What counts as "which chat" is decided in
 *      one function from the client's own request metadata. The fixtures use the
 *      shape P4-0 observed from Codex. They pin that only the thread id is read
 *      (never the window, call or item ids, never anything a model said), that a
 *      new thread is a new key, and that an unrecognised request names no chat.
 *
 *   C. REACHABILITY (static import graph). From every egress seam (published
 *      render, `.md` and `llms.txt`, share, every export and the Finder feed, AI
 *      and MCP reads, WebMCP, search, the content API, the Y.Doc server, the
 *      logger), no chain of imports may lead to the module or to the two files
 *      that hold it. Isolation (A) says who may name the module; this says that
 *      a seam cannot get there through a helper either. The seam list is the
 *      contract: add a seam here when you add one.
 *
 *   D. MODULE RULES (static). Inside the module: only `contentChatLink` is
 *      touched, no raw SQL, every query names `userId` (a collaborator opening
 *      the same note reads nothing), nothing reads an error's message, and a
 *      logger call may carry only the error's class name and code.
 *
 *   E. THE WRITER AGAINST A CANARY (behavior). `stampWith` runs against a
 *      recording fake with a canary chat link. It must touch one table, key every
 *      query by user, store the link only in the row that holds it, and return an
 *      outcome with no trace of the link when the database throws an error whose
 *      message contains it (a Prisma validation error does exactly that).
 *
 *   F. NO TABLE WALKERS. Nothing may enumerate every Prisma model or table
 *      (backup, bulk export, schema introspection): it would sweep the link in.
 *
 * Why not a canary through each serializer: the link is not on a note, so a
 * serializer is never handed it. The thing to test is that nothing can hand it
 * over, which is what C, D and F pin, and that the one writer leaks nothing, E.
 *
 * Runs with no database. Usage: pnpm chat-provenance:check
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import {
  buildCodexThreadUrl,
  chatKeyOf,
  extractChatIdentity,
  vendorFromUserAgent,
  type ChatIdentity,
} from "../lib/domain/chat-provenance/identity-pure";
import { MAX_CHATS_PER_ITEM, stampWith, type ChatLinkDb } from "../lib/domain/chat-provenance/stamp-pure";

const ROOT = resolve(__dirname, "..");

let failures = 0;
function check(ok: boolean, message: string, detail?: string): void {
  if (ok) return;
  failures += 1;
  console.error(`  FAIL  ${message}${detail ? ` — ${detail}` : ""}`);
}

// ── A. Isolation ────────────────────────────────────────────────────────────

/** Files (outside the module itself) that may import `lib/domain/chat-provenance/**`. */
const MODULE_IMPORTERS = new Set([
  "app/api/mcp/route.ts", // reads the chat identity off the request, runs the handler inside it
  "lib/domain/mcp/server.ts", // the one seam that notes "an AI edited this item"
  "scripts/validate-chat-provenance.ts",
]);

/** Files that may name the table or its back-relation. Everything in this module is exempt. */
const TABLE_USERS = new Set(["scripts/validate-chat-provenance.ts"]);

const MODULE_DIR = "lib/domain/chat-provenance/";
const SCAN_ROOTS = ["app", "components", "extensions", "lib", "prisma", "scripts", "server", "state", "desktop", "mobile", "tests"];
const SKIP_DIRS = new Set(["node_modules", ".next", "generated", ".local", ".claude", "archive", "dist", "build", ".turbo"]);
const CODE_FILE = /\.(ts|tsx|mts|cts|js|mjs)$/;

function walk(dir: string, out: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) walk(full, out);
    else if (CODE_FILE.test(name)) out.push(full);
  }
}

const files: string[] = [];
for (const root of SCAN_ROOTS) walk(join(ROOT, root), files);

const IMPORTS_MODULE = /from\s+["'][^"']*chat-provenance\/[^"']*["']|import\s*\(\s*["'][^"']*chat-provenance\/|require\(\s*["'][^"']*chat-provenance\//;
const NAMES_TABLE = /\bcontentChatLink\b|\bContentChatLink\b|\bchatLinks\b/;

for (const full of files) {
  const rel = relative(ROOT, full).split("\\").join("/");
  if (rel.startsWith(MODULE_DIR)) continue;
  const text = readFileSync(full, "utf8");
  if (IMPORTS_MODULE.test(text)) {
    check(MODULE_IMPORTERS.has(rel), `${rel} imports lib/domain/chat-provenance but is not on the importer list`, "add it to MODULE_IMPORTERS in this gate only if it must read the chat link, and review that it never reaches a shared, published or exported surface");
  }
  if (NAMES_TABLE.test(text)) {
    check(TABLE_USERS.has(rel), `${rel} names the chat-link table (ContentChatLink / chatLinks)`, "only lib/domain/chat-provenance/** may; a deliberate join elsewhere is a leak risk");
  }
}

// The module itself: nothing in it may read a tool's arguments (that is where a model's words live).
for (const full of files) {
  const rel = relative(ROOT, full).split("\\").join("/");
  if (!rel.startsWith(MODULE_DIR)) continue;
  const text = readFileSync(full, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  check(!/\.arguments\b|\bargs\b/.test(text), `${rel} reads tool arguments`, "the chat identity comes from request metadata only, never from what the model sent");
}

// ── B. Identity rules ───────────────────────────────────────────────────────

const THREAD_A = "019b3c7e-52aa-7d10-8e4f-0a1b2c3d4e5f";
const THREAD_B = "019b3c80-1111-7222-8333-444455556666";
const WINDOW = "7a7a7a7a-1111-4222-8333-aaaaaaaaaaaa";
const TURN = "5e5e5e5e-1111-4222-8333-bbbbbbbbbbbb";

/** The shape P4-0 observed on every Codex tools/call, with synthetic ids. */
function codexMeta(thread: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    callId: "call_9f8e7d6c",
    "x-codex-turn-metadata": JSON.stringify({
      session_id: thread,
      thread_id: thread,
      workspace_kind: "development",
      turn_id: TURN,
      ui_locale: "en-US",
      thread_source: "user",
    }),
    threadId: thread,
    sessionId: thread,
    windowId: WINDOW,
    itemId: "item_0001",
    ...extra,
  };
}

const UA = "codex-mcp-client/0.179.0-alpha.5.1";
const a1 = extractChatIdentity({ meta: codexMeta(THREAD_A), userAgent: UA });
const a2 = extractChatIdentity({ meta: codexMeta(THREAD_A, { callId: "call_other", itemId: "item_0002", windowId: TURN }), userAgent: UA });
const b1 = extractChatIdentity({ meta: codexMeta(THREAD_B), userAgent: UA });

check(a1.vendor === "codex" && a1.chatId === THREAD_A, "Codex: the thread id is read from _meta.threadId");
check(a1.url === `codex://threads/${THREAD_A}`, "Codex: the link is built as codex://threads/<id>");
check(chatKeyOf(a1) === chatKeyOf(a2) && chatKeyOf(a1) !== "", "Codex: the same thread is the same key whatever callId, itemId and windowId say");
check(chatKeyOf(a1) !== chatKeyOf(b1), "Codex: a new thread is a new key");
check(!chatKeyOf(a1).includes(THREAD_A.slice(0, 8)), "the key is a hash, not the id");

// Only the thread: each of the other ids, alone, names no chat.
for (const field of ["windowId", "callId", "itemId", "progressToken", "turn_id"]) {
  const id = extractChatIdentity({ meta: { [field]: THREAD_A }, userAgent: UA });
  check(id.chatId === null && id.url === null, `${field} alone is never taken for a chat id`);
}
const turnOnly = extractChatIdentity({ meta: { "x-codex-turn-metadata": JSON.stringify({ turn_id: THREAD_A, window_id: THREAD_A }) }, userAgent: UA });
check(turnOnly.vendor === "codex" && turnOnly.chatId === null, "turn metadata without a thread id is Codex with no chat");

// The id inside the JSON string is enough when the top-level fields are missing; an object works too.
const viaJson = extractChatIdentity({ meta: { "x-codex-turn-metadata": JSON.stringify({ thread_id: THREAD_A }) }, userAgent: UA });
check(viaJson.chatId === THREAD_A, "Codex: falls back to thread_id inside x-codex-turn-metadata");
const viaObject = extractChatIdentity({ meta: { "x-codex-turn-metadata": { thread_id: THREAD_A } }, userAgent: UA });
check(viaObject.chatId === THREAD_A, "Codex: the turn metadata may arrive as an object");

// Nothing is taken on trust: a link must be a UUID, and a made-up value builds no link.
check(buildCodexThreadUrl("not-a-uuid") === null, "no link is built from a value that is not a UUID");
check(extractChatIdentity({ meta: { threadId: "../../etc/passwd" }, userAgent: UA }).chatId === null, "a path-shaped threadId is not an id");
check(extractChatIdentity({ meta: { threadId: `${THREAD_A}/../x` }, userAgent: UA }).url === null, "a threadId with a suffix builds no link");
check(extractChatIdentity({ meta: { threadId: ["x"] }, userAgent: UA }).chatId === null, "a non-string threadId is not an id");

// ChatGPT: a per-conversation key groups notes; it never becomes a link.
const gpt = extractChatIdentity({ meta: { "openai/session": "v1/sess_Zk3u9QpL7mXa41", "openai/locale": "en-US" }, userAgent: "openai-mcp/1.0" });
check(gpt.vendor === "chatgpt" && gpt.chatId === "v1/sess_Zk3u9QpL7mXa41" && gpt.url === null, "ChatGPT: openai/session groups notes and builds no link");
check(extractChatIdentity({ meta: { "openai/session": "has spaces in it" }, userAgent: "openai-mcp/1.0" }).chatId === null, "ChatGPT: a key with spaces is rejected");
check(extractChatIdentity({ meta: { "openai/session": "x".repeat(500) }, userAgent: "openai-mcp/1.0" }).chatId === null, "ChatGPT: an over-long key is rejected");

// Unrecognised requests name no chat; the vendor falls back to the user-agent.
check(vendorFromUserAgent("codex-mcp-client/0.179") === "codex", "user-agent: codex");
check(vendorFromUserAgent("openai-mcp/1.0") === "chatgpt" && vendorFromUserAgent("ChatGPT-User") === "chatgpt", "user-agent: chatgpt");
check(vendorFromUserAgent("Claude-User") === "claude" && vendorFromUserAgent("anthropic-ai") === "claude", "user-agent: claude");
check(vendorFromUserAgent("curl/8.7.1") === "other" && vendorFromUserAgent(null) === "other", "user-agent: anything else is other");
for (const meta of [null, undefined, "text", 42, [], {}, { threadId: null }]) {
  const id = extractChatIdentity({ meta, userAgent: "curl/8" });
  check(id.vendor === "other" && id.chatId === null && id.url === null, `unrecognised _meta (${JSON.stringify(meta)}) names no chat`);
}
check(chatKeyOf({ vendor: "claude", chatId: null, url: null }) === "", "no id means the empty key (one row per vendor per item)");

// ── shared helpers for C, D and F ───────────────────────────────────────────

const relOf = (full: string): string => relative(ROOT, full).split("\\").join("/");
const stripComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const stripStrings = (text: string): string => text.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');

/** The text between the parentheses of the call whose "(" is at `open`. */
function callArgs(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return text.slice(open + 1);
}

// ── C. Reachability ─────────────────────────────────────────────────────────

/**
 * Every place a note, or something made from one, leaves the system. A seam is a
 * directory (trailing "/") or one file. Each entry must match at least one file,
 * so renaming a folder cannot quietly shrink what this gate covers.
 */
const EGRESS_SEAMS: Array<[string, string[]]> = [
  ["published pages, .md, llms.txt, sitemap, embeds", ["app/(public)/", "components/public/", "lib/domain/publishing/", "app/api/public/", "app/llms.txt/", "app/sitemap.xml/", "app/embed/", "extensions/publishing/", "extensions/live-demos/"]],
  ["share links", ["app/api/content/share-links/"]],
  ["exports, downloads, the .dgnote and Finder feed", ["lib/domain/export/", "app/api/content/export/", "app/api/content/content/[id]/download/", "lib/domain/sync/"]],
  ["AI chat, AI context, WebMCP, the browser extension", ["lib/domain/ai/", "lib/domain/ai-context/", "app/api/ai/", "lib/domain/webmcp/", "lib/domain/browser-extension/"]],
  ["MCP reads (not server.ts, which holds the writer)", ["lib/domain/mcp/read.ts", "lib/domain/mcp/tools/", "lib/domain/mcp/cards/"]],
  ["search, the content API and its caches", ["lib/domain/search/", "lib/domain/content/", "app/api/content/"]],
  ["the Y.Doc server and the logger", ["lib/domain/collaboration/", "server/hocuspocus/", "lib/core/logger/"]],
];

/** The module, and the two files allowed to hold it. No seam may import its way to any of them. */
const HOLDERS = new Set(["app/api/mcp/route.ts", "lib/domain/mcp/server.ts"]);
const isTarget = (rel: string): boolean => rel.startsWith(MODULE_DIR) || HOLDERS.has(rel);

const GRAPH_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs"];
const knownFiles = new Set(files.map(relOf));

function resolveImport(fromRel: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) base = specifier.slice(2);
  else if (specifier.startsWith(".")) base = posix.join(posix.dirname(fromRel), specifier);
  else return null; // a package
  const candidates = [base, ...GRAPH_EXTENSIONS.map((ext) => base + ext), ...GRAPH_EXTENSIONS.map((ext) => `${base}/index${ext}`)];
  return candidates.find((candidate) => knownFiles.has(candidate)) ?? null;
}

// Line-anchored so a glob like "**/*.ts" in a string can never open a "comment" and eat real imports.
// A type-only import carries no runtime reach, so it is not an edge. A computed dynamic import is
// invisible here, which is the one blind spot of a static graph.
const STATIC_IMPORT = /^[ \t]*(?:import|export)\s+(?!type\b)(?:[^"'`;]*?\s+from\s+)?["']([^"']+)["']/gm;
const DYNAMIC_IMPORT = /\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g;

const edges = new Map<string, string[]>();
for (const full of files) {
  const rel = relOf(full);
  const text = readFileSync(full, "utf8");
  const out: string[] = [];
  for (const pattern of [STATIC_IMPORT, DYNAMIC_IMPORT]) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const resolved = resolveImport(rel, match[1]);
      if (resolved) out.push(resolved);
    }
  }
  edges.set(rel, out);
}

/** The first chain of imports from a seed file to a target, or null. */
function chainToTarget(seeds: string[]): string[] | null {
  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  for (const seed of seeds) {
    if (!parent.has(seed)) {
      parent.set(seed, null);
      queue.push(seed);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    if (isTarget(current)) {
      const chain: string[] = [];
      for (let node: string | null = current; node; node = parent.get(node) ?? null) chain.unshift(node);
      return chain;
    }
    for (const next of edges.get(current) ?? []) {
      if (!parent.has(next)) {
        parent.set(next, current);
        queue.push(next);
      }
    }
  }
  return null;
}

for (const [label, entries] of EGRESS_SEAMS) {
  for (const entry of entries) {
    const seeds = [...knownFiles].filter((rel) => (entry.endsWith("/") ? rel.startsWith(entry) : rel === entry));
    check(seeds.length > 0, `egress seam "${entry}" (${label}) matches no file`, "a folder was renamed or removed; update EGRESS_SEAMS so the gate still covers it");
    const chain = chainToTarget(seeds);
    check(chain === null, `egress seam "${entry}" (${label}) can reach the chat-link module through imports`, chain ? chain.join(" -> ") : undefined);
  }
}

// ── D. Module rules ─────────────────────────────────────────────────────────

const READ_RECEIVERS = /\b(prisma|db|tx|client)\.(\$?\w+)/g;
const RAW_SQL = /\$queryRaw|\$executeRaw|\$queryRawUnsafe|\$executeRawUnsafe|\$transaction/;
/** What a logger call inside the module may mention once its string literals are removed. */
const LOGGER_IDENTIFIERS = new Set(["layer", "event", "summary", "attrs"]);

for (const full of files) {
  const rel = relOf(full);
  if (!rel.startsWith(MODULE_DIR)) continue;
  const text = stripStrings(stripComments(readFileSync(full, "utf8")));

  for (const match of text.matchAll(READ_RECEIVERS)) {
    check(match[2] === "contentChatLink", `${rel} touches ${match[1]}.${match[2]}`, "this module may touch the contentChatLink delegate and nothing else");
  }
  check(!RAW_SQL.test(text), `${rel} uses raw SQL or a transaction`, "raw SQL can reach another table or skip the user filter");
  check(!/\.(message|stack|cause)\b/.test(text), `${rel} reads an error's message, stack or cause`, "a Prisma validation error's message embeds the failing call's arguments, chat link included");

  for (const match of text.matchAll(/\.contentChatLink\.(\w+)\s*\(/g)) {
    const args = callArgs(text, (match.index ?? 0) + match[0].length - 1);
    check(/\buserId/.test(args), `${rel}: contentChatLink.${match[1]}(...) does not name userId`, "every query is keyed by the user so a collaborator on the same note reads and changes nothing");
  }

  for (const match of text.matchAll(/\blogger\.(?:trace|debug|info|warn|error)\s*\(/g)) {
    const args = callArgs(text, (match.index ?? 0) + match[0].length - 1);
    for (const identifier of new Set(args.match(/[A-Za-z_$][\w$]*/g) ?? [])) {
      check(LOGGER_IDENTIFIERS.has(identifier), `${rel}: a logger call mentions "${identifier}"`, "the module may log only layer, event, summary and a prepared attrs of the error's class name and code");
    }
  }
}

// ── E. The writer against a canary ──────────────────────────────────────────

const CANARY_ID = "canary-chat-id-7f3a";
const CANARY_URL = "codex://threads/canary-url-7f3a";
const USER = "00000000-0000-4000-8000-000000000001";
const ITEM = "00000000-0000-4000-8000-000000000002";
const CANARY_IDENTITY: ChatIdentity = { vendor: "codex", chatId: CANARY_ID, url: CANARY_URL };

interface RecordedCall {
  model: string;
  op: string;
  args: Record<string, unknown>;
}

/** A database that records every call, on any model, and lets a test make one operation throw. */
function recorder(overrides: Record<string, (args: Record<string, unknown>) => unknown> = {}): { db: ChatLinkDb; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const db = new Proxy(
    {},
    {
      get: (_target, model) =>
        new Proxy(
          {},
          {
            get: (_t, op) => async (args: Record<string, unknown>) => {
              calls.push({ model: String(model), op: String(op), args });
              const override = overrides[String(op)];
              if (override) return override(args);
              return op === "findMany" ? [] : {};
            },
          },
        ),
    },
  );
  return { db: db as unknown as ChatLinkDb, calls };
}

const dump = (value: unknown): string => JSON.stringify(value) ?? "";
const request = (identity: ChatIdentity = CANARY_IDENTITY, clientName = "Codex") => ({ userId: USER, contentId: ITEM, identity, clientName });

async function writerAgainstCanary(): Promise<void> {
  {
    const { db, calls } = recorder();
    const outcome = await stampWith(db, request());
    check(outcome.status === "stamped", "stamp: a normal write is stamped");
    check(calls.every((call) => call.model === "contentChatLink"), "stamp: touches only contentChatLink", [...new Set(calls.map((call) => call.model))].join(","));
    check(calls.every((call) => ["upsert", "findMany", "deleteMany"].includes(call.op)), "stamp: uses only upsert, findMany and deleteMany", calls.map((call) => call.op).join(","));
    const upsert = calls.find((call) => call.op === "upsert");
    check((upsert?.args.create as { url?: string } | undefined)?.url === CANARY_URL, "stamp: the link is stored in the row's url");
    check(!dump(calls).includes(CANARY_ID), "stamp: the raw chat id is never stored (only its hash and the link)");
    check(calls.filter((call) => call.op !== "upsert").every((call) => !dump(call.args).includes("canary-url")), "stamp: the link appears in no query but the upsert");
    const find = calls.find((call) => call.op === "findMany");
    const where = find?.args.where as { userId?: string; contentId?: string } | undefined;
    check(where?.userId === USER && where?.contentId === ITEM, "stamp: the prune looks only at this user's rows for this item");
    check(find?.args.skip === MAX_CHATS_PER_ITEM, `stamp: keeps the latest ${MAX_CHATS_PER_ITEM} chats per item`);
  }

  {
    const { db, calls } = recorder({ findMany: () => [{ id: "row-1" }, { id: "row-2" }] });
    await stampWith(db, request());
    const del = calls.filter((call) => call.op === "deleteMany");
    const delWhere = del[0]?.args.where as { userId?: string; id?: { in?: string[] } } | undefined;
    check(del.length === 1 && delWhere?.userId === USER && dump(delWhere?.id?.in) === dump(["row-1", "row-2"]), "prune: deletes exactly the stale rows, scoped to the user");
    const none = recorder();
    await stampWith(none.db, request());
    check(none.calls.every((call) => call.op !== "deleteMany"), "prune: deletes nothing when nothing is stale");
  }

  // A database error whose message embeds the call's arguments (a Prisma validation error does).
  {
    const leaky = Object.assign(new Error(`Invalid prisma.contentChatLink.upsert() invocation: { create: { url: "${CANARY_URL}" } }`), { name: "PrismaClientValidationError" });
    const outcome = await stampWith(recorder({ upsert: () => { throw leaky; } }).db, request());
    check(outcome.status === "failed" && outcome.errorName === "PrismaClientValidationError", "error: a failed write is reported by class name");
    check(!dump(outcome).includes("canary"), "error: the outcome carries no trace of the link when the error's message does", dump(outcome));
  }
  for (const code of ["P2021", "P2022"]) {
    const outcome = await stampWith(recorder({ upsert: () => { throw Object.assign(new Error("missing"), { name: "PrismaClientKnownRequestError", code }); } }).db, request());
    check(outcome.status === "table_missing" && outcome.errorCode === code, `error: ${code} means the migration has not run`);
  }
  for (const thrown of ["canary-url-7f3a", { name: "x canary-url-7f3a", code: "canary" }, null, undefined, 42]) {
    const outcome = await stampWith(recorder({ upsert: () => { throw thrown; } }).db, request());
    check(outcome.status === "failed" && !dump(outcome).includes("canary"), `error: a thrown ${dump(thrown)} is contained and leaks nothing`, dump(outcome));
  }

  {
    const { db, calls } = recorder();
    await stampWith(db, request({ vendor: "chatgpt", chatId: "v1/sess_Zk3u9QpL7mXa41", url: null }));
    const upsert = calls.find((call) => call.op === "upsert");
    check(!("url" in (upsert?.args.update as object)), "stamp: a write with no link does not clear a stored link");
    const none = recorder();
    await stampWith(none.db, request({ vendor: "claude", chatId: null, url: null }));
    const key = (none.calls[0]?.args.where as { userId_contentId_vendor_chatKey?: { chatKey?: string } } | undefined)?.userId_contentId_vendor_chatKey;
    check(key?.chatKey === "", "stamp: no chat id is the empty key, one row per vendor per item");
    const longName = recorder();
    await stampWith(longName.db, request(CANARY_IDENTITY, "x".repeat(300)));
    check(((longName.calls[0]?.args.create as { clientName?: string })?.clientName ?? "").length === 80, "stamp: the client name is capped at 80 characters");
  }
}

// ── F. No table walkers ─────────────────────────────────────────────────────

/**
 * Files allowed to enumerate every model or table. Adding one is a decision to review: say what it
 * does with the list. Looking at ONE table's columns (`information_schema.columns`) is not walking.
 */
const TABLE_WALKERS = new Set<string>([
  "scripts/validate-chat-provenance.ts", // this gate names the patterns
  "prisma/scripts/check-db-tables.ts", // lists which table NAMES exist; reads no rows
]);
const WALKS_ALL_TABLES = /\b(?:getDMMF|datamodel\.models|Prisma\.dmmf|Prisma\.ModelName|information_schema\.tables|pg_dump|pg_tables)\b/;
for (const full of files) {
  const rel = relOf(full);
  if (TABLE_WALKERS.has(rel)) continue;
  if (WALKS_ALL_TABLES.test(stripComments(readFileSync(full, "utf8")))) {
    check(false, `${rel} enumerates every Prisma model or table`, "a backup, bulk export or introspection that walks all tables would sweep in ContentChatLink; list the file in TABLE_WALKERS and exclude the table explicitly");
  }
}

writerAgainstCanary()
  .then(() => {
    if (failures > 0) {
      console.error(`\nchat-provenance gate: ${failures} failure(s)`);
      process.exit(1);
    }
    console.log(`chat-provenance gate: ok (${files.length} files scanned, ${EGRESS_SEAMS.reduce((n, [, e]) => n + e.length, 0)} egress seams, writer run against a canary)`);
  })
  .catch((error: unknown) => {
    console.error("chat-provenance gate: the writer check itself crashed:", error);
    process.exit(1);
  });
