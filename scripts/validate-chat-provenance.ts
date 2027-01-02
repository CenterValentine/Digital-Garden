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
 *   G. THE READER AND ITS SURFACES (P4-2). One owner-only endpoint is the only
 *      door to the table: it requires a signed-in user, checks the admin switch
 *      BEFORE it reads, and is never cached. The chip, toolbar mark and Details
 *      view import only the pure view/URL files (never the table module), the
 *      browser store never persists (browser storage is shared across accounts),
 *      and the desktop shell opens a chat address only after its own copy of the
 *      allowlist agrees. The address allowlist and the wording the surfaces show
 *      run as fixtures against BOTH copies of the predicate.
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
import { linkWith, MAX_CHATS_PER_ITEM, MAX_OPENS_PER_ITEM, stampWith, type ChatUse, type ChatLinkDb } from "../lib/domain/chat-provenance/stamp-pure";
import { chatIdOfUrl, classifyChatUrl as classifyChatUrlWeb, describeRefusal } from "../lib/domain/chat-provenance/chat-url-pure";
import { classifyChatUrl as classifyChatUrlDesktop } from "../desktop/src/shared/chat-link";
import { CHAT_APP_BUNDLE_IDS, CHAT_APP_VENDORS } from "../desktop/src/shared/chat-app";
import { NOT_SYNCED, SYNCED_MODELS } from "../lib/domain/sync/synced-models";
import { parseWebToNativeMessage } from "../desktop/src/shared/messages";
import { brandOf, chipViewOf, detailRowsOf, formatWhen, linkedChatsOf, type ChatLinkRow } from "../lib/domain/chat-provenance/view-pure";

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
  "app/api/chat-provenance/[contentId]/route.ts", // the owner-only reader: the ONLY door to the table (G)
  "components/content/content/ContentPathBreadcrumb.tsx", // mounts the chip slot over the breadcrumb row
  "components/content/toolbar/ContentToolbar.tsx", // mounts the toolbar mark
  "components/content/ai-context/ContextTab.tsx", // the "Written by" sub-tab
  "components/content/BacklinksPanel.tsx", // mounts "Chats" in the Links view; the rows come from the owner-only hook
  "state/chat-provenance-store.ts", // type-only: the row shape the endpoint sends
  "scripts/validate-chat-provenance.ts",
]);

/**
 * The UI that draws the chip, the toolbar mark and the Details view. It may import
 * the module's PURE files (view, URL, identity types) and nothing else of it, which
 * section G pins; it may never name the table, which the loop below pins.
 */
const UI_DIR = "components/content/chat-provenance/";

/**
 * Files that may name the table or its back-relation. Everything in this module is exempt.
 * The sync classification list names it as a data key ("never synced"); G7 pins that the
 * file stays pure data, so the name there can never be a query. The smoke reads the rows of
 * the throwaway user it creates, in a local database only.
 */
const TABLE_USERS = new Set(["scripts/validate-chat-provenance.ts", "lib/domain/sync/synced-models.ts", "scripts/chat-links-smoke.ts"]);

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
  if (!rel.startsWith(UI_DIR) && IMPORTS_MODULE.test(text)) {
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
  ["published pages, .md, llms.txt, sitemap", ["app/(public)/", "components/public/", "lib/domain/publishing/", "app/api/public/", "app/llms.txt/", "app/sitemap.xml/", "extensions/publishing/", "extensions/live-demos/"]],
  ["share links", ["app/api/content/share-links/"]],
  ["exports, downloads, the .dgnote and Finder feed", ["lib/domain/export/", "app/api/content/export/", "app/api/content/content/[id]/download/", "lib/domain/sync/"]],
  ["AI chat, AI context, WebMCP, the browser extension", ["lib/domain/ai/", "lib/domain/ai-context/", "app/api/ai/", "lib/domain/webmcp/", "lib/domain/browser-extension/"]],
  ["MCP reads and the server (Scribe imports it)", ["lib/domain/mcp/server.ts", "lib/domain/mcp/read.ts", "lib/domain/mcp/tools/", "lib/domain/mcp/cards/"]],
  ["search, the content API and its caches", ["lib/domain/search/", "lib/domain/content/", "app/api/content/"]],
  ["the Y.Doc server and the logger", ["lib/domain/collaboration/", "server/hocuspocus/", "lib/core/logger/"]],
];

/**
 * The module, the files allowed to hold it, the reader endpoint, and the UI that
 * draws the chip. No seam may import its way to any of them. (The browser store
 * only imports a type from the module, which is not an edge, so it is not a target.)
 */
const HOLDERS = new Set(["app/api/mcp/route.ts", "app/api/chat-provenance/[contentId]/route.ts"]);
const isTarget = (rel: string): boolean => rel.startsWith(MODULE_DIR) || rel.startsWith(UI_DIR) || HOLDERS.has(rel);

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

/**
 * The pages under app/embed/ are the owner's own editor inside the browser extension's
 * iframe, not a public output: each loads only content the signed-in user owns, so the
 * chip may appear there and they are not an egress seam. This rule keeps that true. A page
 * that renders content must read the session and scope by it, so a public embed added
 * later fails here instead of quietly joining the chip's reach. app/embed/blank/ renders
 * nothing and app/embed/auth/ only redirects, so neither is a content page.
 */
const EMBED_NO_CONTENT = new Set(["app/embed/blank/page.tsx"]);
const embedPages = [...knownFiles].filter((rel) => /^app\/embed\/.+\/page\.tsx$/.test(rel) && !EMBED_NO_CONTENT.has(rel));
check(embedPages.length > 0, "no embed content page was found under app/embed/", "the folder moved; update this rule so the embed surface is still checked");
for (const rel of embedPages) {
  const text = stripStrings(stripComments(readFileSync(resolve(ROOT, rel), "utf8")));
  check(/\b(?:getSession|validateSession)\s*\(/.test(text), `${rel} renders content but never reads the session`, "an embed page must authenticate; the chat link is shown only to the owner who is signed in");
  check(/\bsession\.user\.id\b/.test(text), `${rel} never scopes by the signed-in user`, "an embed page must load only content the session's user owns");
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
const request = (identity: ChatIdentity = CANARY_IDENTITY, clientName = "Codex", use: ChatUse = "write") => ({ userId: USER, contentId: ITEM, identity, clientName, use });

async function writerAgainstCanary(): Promise<void> {
  {
    const { db, calls } = recorder();
    const outcome = await stampWith(db, request());
    check(outcome.status === "stamped", "stamp: a normal write is stamped");
    check(calls.every((call) => call.model === "contentChatLink"), "stamp: touches only contentChatLink", [...new Set(calls.map((call) => call.model))].join(","));
    check(calls.every((call) => ["upsert", "updateMany", "findMany", "deleteMany"].includes(call.op)), "stamp: uses only upsert, updateMany, findMany and deleteMany", calls.map((call) => call.op).join(","));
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

  // What the chat did: wrote, started, or only showed the item. A weaker claim never overwrites a stronger one.
  {
    type Args = { where?: { userId?: string; chatKey?: string; source?: unknown }; data?: Record<string, unknown>; create?: { source?: string }; update?: Record<string, unknown>; skip?: number };
    const run = async (use: ChatUse, identity: ChatIdentity = CANARY_IDENTITY, name = "Codex") => {
      const { db, calls } = recorder();
      const outcome = await stampWith(db, request(identity, name, use));
      const one = (op: string): Args => (calls.find((call) => call.op === op)?.args ?? {}) as Args;
      return { outcome, calls, upsert: one("upsert"), move: one("updateMany"), prune: one("findMany") };
    };
    const [write, start, open] = [await run("write"), await run("start"), await run("open")];
    check(write.upsert.create?.source === "mcp-write" && start.upsert.create?.source === "mcp-start" && open.upsert.create?.source === "mcp-open", "stamp: a new row says whether the chat wrote, started or only opened the item");
    check(!("lastAt" in (open.upsert.update ?? {})) && !("source" in (open.upsert.update ?? {})), "open: showing an item never changes the time or the claim of a chat that wrote it", dump(open.upsert.update));
    check(open.move.where?.source === "mcp-open" && dump(Object.keys(open.move.data ?? {}).sort()) === dump(["clientName", "lastAt"]), "open: only a row that is itself an open is refreshed");
    check(dump(write.move.where?.source) === dump({ in: ["mcp-open", "paste"] }) && write.move.data?.source === "mcp-write" && "firstAt" in (write.move.data ?? {}), "write: a chat that had only opened the item becomes a writer, dated from the write; one that started it stays the starter");
    for (const { move } of [write, start, open]) check(move.where?.userId === USER && typeof move.where.chatKey === "string", "stamp: the second write is one chat's row, scoped to the user");
    check(write.prune.skip === MAX_CHATS_PER_ITEM && dump(write.prune.where?.source) === dump({ not: "mcp-open" }), "prune: a write trims only chats with a claim");
    check(open.prune.skip === MAX_OPENS_PER_ITEM && open.prune.where?.source === "mcp-open", "prune: opens trim only opens, so they never push out the chat that wrote the item");
    const nameless = await run("open", { vendor: "other", chatId: null, url: null }, "My script");
    check(nameless.outcome.status === "skipped" && nameless.calls.length === 0, "open: an app we cannot name leaves no record of looking");
    check((await run("open", { vendor: "other", chatId: null, url: null }, "Gemini")).outcome.status === "stamped", "open: an app named by its connection is recorded");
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

  // L2, "Link this chat…": linkWith judges the address before any query, and only touches this item.
  const PASTED = `codex://threads/${THREAD_A}`;
  const pasteRequest = (url: string) => ({ userId: USER, contentId: ITEM, url });
  const hasChatKey = (args: Record<string, unknown>): boolean => "chatKey" in ((args.select as object | undefined) ?? {});
  for (const bad of [`https://chatgpt.com/share/${THREAD_A}`, `https://claude.ai/share/${THREAD_A}`, `https://evil.example/c/${THREAD_A}`, "javascript:alert(1)", CANARY_URL, ""]) {
    const { db, calls } = recorder();
    const outcome = await linkWith(db, pasteRequest(bad));
    check(outcome.status === "refused" && calls.length === 0, `link: refuses ${dump(bad).slice(0, 48)} before any query`, `${dump(outcome)} after ${calls.length} call(s)`);
  }
  {
    const { db, calls } = recorder();
    const outcome = await linkWith(db, pasteRequest(PASTED));
    check(outcome.status === "linked", "link: an allowed address is linked");
    check(calls.every((call) => call.model === "contentChatLink"), "link: touches only contentChatLink");
    check(calls.every((call) => ["findMany", "upsert", "updateMany", "deleteMany"].includes(call.op)), "link: uses only findMany, upsert, updateMany and deleteMany", calls.map((call) => call.op).join(","));
    check(calls.every((call) => dump(call.args.where ?? call.args).includes(USER)), "link: every query is keyed by the user");
    const upsert = calls.find((call) => call.op === "upsert");
    const create = upsert?.args.create as { source?: string; url?: string; userId?: string; clientName?: string | null } | undefined;
    check(create?.source === "paste" && create.url === PASTED && create.userId === USER && create.clientName === null, "link: a new row is source 'paste', carries the address, and belongs to the user");
    const key = (upsert?.args.where as { userId_contentId_vendor_chatKey?: { chatKey?: string } } | undefined)?.userId_contentId_vendor_chatKey?.chatKey;
    check(key === chatKeyOf({ vendor: "codex", chatId: THREAD_A, url: PASTED }), "link: a pasted Codex address has the same key as the server-built row for that thread, so the two merge into one");
    check(!dump(calls).includes(THREAD_A.toUpperCase()) && !calls.some((call) => call.op === "updateMany"), "link: nothing is spread to other rows when there is nothing to complete");
  }
  {
    // A "written by" row the server could not link learns the address: one row, this user's, this item's.
    const { db, calls } = recorder({ findMany: (args) => (hasChatKey(args) ? [{ id: "bare-1", chatKey: "some-session-key", url: null }] : []) });
    await linkWith(db, pasteRequest(`https://chatgpt.com/c/${THREAD_B}`));
    const updates = calls.filter((call) => call.op === "updateMany");
    const where = updates[0]?.args.where as { userId?: string; id?: string; chatKey?: unknown } | undefined;
    check(updates.length === 1 && where?.userId === USER && where.id === "bare-1" && where.chatKey === undefined, "link: an address-less row of that app learns the address; one row, matched by id, scoped to the user");
    check(!calls.some((call) => call.op === "upsert"), "link: no second row is made when an address-less row can take it");
  }
  {
    // Two address-less rows: the one the chip leads with (a writer) is the one being linked, even if an open is newer.
    const rows = [{ id: "open-1", chatKey: "a", url: null, source: "mcp-open" }, { id: "wrote-1", chatKey: "b", url: null, source: "mcp-write" }];
    const { db, calls } = recorder({ findMany: (args) => (hasChatKey(args) ? rows : []) });
    await linkWith(db, pasteRequest(`https://chatgpt.com/c/${THREAD_B}`));
    check((calls.find((call) => call.op === "updateMany")?.args.where as { id?: string } | undefined)?.id === "wrote-1", "link: the chat the chip leads with learns the address, not one that only had the item open");
  }
  {
    // The same chat already has a row: it is refreshed in place, never duplicated and never spread.
    const key = chatKeyOf({ vendor: "chatgpt", chatId: THREAD_B, url: null });
    const { db, calls } = recorder({ findMany: (args) => (hasChatKey(args) ? [{ id: "same-1", chatKey: key, url: null }] : []) });
    await linkWith(db, pasteRequest(`https://chatgpt.com/c/${THREAD_B}`));
    check(calls.some((call) => call.op === "upsert") && !calls.some((call) => call.op === "updateMany"), "link: a row for the same chat is refreshed through the upsert, not duplicated");
  }
  {
    const leaky = Object.assign(new Error(`Invalid prisma.contentChatLink.upsert() invocation: { create: { url: "${PASTED}" } }`), { name: "PrismaClientValidationError" });
    const outcome = await linkWith(recorder({ upsert: () => { throw leaky; } }).db, pasteRequest(PASTED));
    check(outcome.status === "failed" && outcome.errorName === "PrismaClientValidationError" && !dump(outcome).includes(THREAD_A), "link: a failed paste is reported by class name and carries no trace of the address", dump(outcome));
    const missing = await linkWith(recorder({ upsert: () => { throw Object.assign(new Error("x"), { name: "PrismaClientKnownRequestError", code: "P2021" }); } }).db, pasteRequest(PASTED));
    check(missing.status === "table_missing", "link: P2021 means the migration has not run");
  }
  {
    // Judged first: the allowlist runs before the first query in the source, not only in the tests above.
    const source = stripComments(readFileSync(join(ROOT, "lib/domain/chat-provenance/stamp-pure.ts"), "utf8"));
    const body = source.slice(source.indexOf("export async function linkWith"));
    check(body.indexOf("classifyChatUrl(") !== -1 && body.indexOf("classifyChatUrl(") < body.indexOf("db.contentChatLink"), "link: linkWith judges the address before its first query");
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


// ── G. The reader and its surfaces ──────────────────────────────────────────

const readText = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const SAMPLE = "019b3c7e-52aa-7d10-8e4f-0a1b2c3d4e5f";

// G1. The address allowlist: same answer from the web copy and the desktop copy.
const ACCEPTED: Array<[string, string, string]> = [
  [`codex://threads/${SAMPLE}`, "codex", "app"],
  [`claude://claude.ai/chat/${SAMPLE}`, "claude", "app"],
  [`https://claude.ai/chat/${SAMPLE}`, "claude", "web"],
  [`https://chatgpt.com/c/${SAMPLE}`, "chatgpt", "web"],
  [`https://chat.openai.com/c/${SAMPLE}`, "chatgpt", "web"],
];
const REFUSED: unknown[] = [
  `https://chatgpt.com/share/${SAMPLE}`, // a public share page is the opposite of this link
  `https://claude.ai/share/${SAMPLE}`,
  `https://chat.openai.com/share/${SAMPLE}`,
  `https://chatgpt.com/c/not-a-uuid`, // each vendor branch must check the id, not only the host
  `https://chat.openai.com/c/not-a-uuid`,
  `https://chatgpt.com/c/`,
  `claude://claude.ai/chat/not-a-uuid`,
  `https://chatgpt.com/c/${SAMPLE}/extra`,
  `https://chatgpt.com/c/${SAMPLE}?model=x`,
  `https://chatgpt.com/c/${SAMPLE}#frag`,
  `https://chatgpt.com:8443/c/${SAMPLE}`,
  `https://user:pw@chatgpt.com/c/${SAMPLE}`,
  `http://chatgpt.com/c/${SAMPLE}`,
  `https://evil.example/c/${SAMPLE}`,
  `https://chatgpt.com.evil.example/c/${SAMPLE}`,
  `https://claude.ai/chat/not-a-uuid`,
  `https://claude.ai/chat/${SAMPLE}/`,
  `codex://threads/${SAMPLE}/x`,
  `codex://threads/not-a-uuid`,
  `codex://other/${SAMPLE}`,
  `claude://evil.example/chat/${SAMPLE}`,
  "javascript:alert(1)",
  "file:///etc/passwd",
  "data:text/html,x",
  "",
  "   ",
  "x".repeat(300),
  null,
  undefined,
  5,
  {},
  ["codex://threads/" + SAMPLE],
];
for (const [address, vendor, kind] of ACCEPTED) {
  const web = classifyChatUrlWeb(address);
  const desktop = classifyChatUrlDesktop(address);
  check(web?.vendor === vendor && web.kind === kind && web.href === address, `address allowlist (web): ${address} should be accepted as ${vendor}/${kind}`);
  check(JSON.stringify(web) === JSON.stringify(desktop), `address allowlist: the web and desktop copies disagree on ${address}`);
}
for (const address of REFUSED) {
  const label = typeof address === "string" ? address.slice(0, 70) : String(address);
  check(classifyChatUrlWeb(address) === null, `address allowlist (web): ${label} should be refused`);
  check(classifyChatUrlDesktop(address) === null, `address allowlist (desktop): ${label} should be refused`);
}

// The two helpers the paste form and the writer share with the allowlist.
check(chatIdOfUrl(`codex://threads/${SAMPLE.toUpperCase()}`) === SAMPLE, "chatIdOfUrl: the id inside an allowed address, lower-cased, so a paste matches the stamp");
check(chatIdOfUrl(`https://chatgpt.com/share/${SAMPLE}`) === null && chatIdOfUrl("codex://threads/x") === null && chatIdOfUrl(undefined) === null, "chatIdOfUrl: nothing for an address the allowlist refuses");
check(/share link/i.test(describeRefusal(`https://chatgpt.com/share/${SAMPLE}`) ?? "") && /share link/i.test(describeRefusal(`https://claude.ai/share/${SAMPLE}`) ?? ""), "describeRefusal: a share link is named as one, so the owner knows what to copy instead");
check((describeRefusal("https://evil.example/c/x") ?? "") !== "" && describeRefusal("") === null && describeRefusal("   ") === null && describeRefusal(`codex://threads/${SAMPLE}`) === null && describeRefusal(5) === null, "describeRefusal: a reason for a bad address, silence for an empty box or a good one");

// G2. What the surfaces say: leads with the newest chat, re-checks the address, never shortens the spoken name.
const NOW_OPTIONS = { locale: "en-US", timeZone: "UTC", now: new Date("2026-12-19T12:00:00Z") };
const chatRow = (over: Partial<ChatLinkRow>): ChatLinkRow => ({
  id: "row-1",
  vendor: "codex",
  url: `codex://threads/${SAMPLE}`,
  clientName: null,
  source: "mcp-write",
  firstAt: "2026-12-17T14:14:00Z",
  lastAt: "2026-12-17T14:14:00Z",
  ...over,
});
check(chipViewOf([], NOW_OPTIONS) === null, "no chats means no chip");
check(JSON.stringify(formatWhen("2026-12-17T14:14:00Z", NOW_OPTIONS)) === JSON.stringify({ short: "Dec 17, 2:14 pm", spoken: "Dec 17 at 2:14 pm" }), "the time is written 'Dec 17, 2:14 pm' (plain spaces, lower-case pm)");
check(formatWhen("2025-12-17T14:14:00Z", NOW_OPTIONS).short.startsWith("Dec 17, 2025"), "a time from another year says the year");
check(formatWhen("not a date", NOW_OPTIONS).short === "", "an unreadable time says nothing rather than 'Invalid Date'");

const linkView = chipViewOf([chatRow({})], NOW_OPTIONS);
check(linkView?.state === "link" && linkView.label === "Back to Codex thread" && linkView.url === `codex://threads/${SAMPLE}`, "a Codex chat with an address reads 'Back to Codex thread' and carries the address");
check(linkView?.accessibleName === "Back to Codex thread, written Dec 17 at 2:14 pm", "the spoken name carries the verb and the time, whatever the eye is shown");
const writtenView = chipViewOf([chatRow({ vendor: "claude", url: null })], NOW_OPTIONS);
check(writtenView?.state === "written" && writtenView.url === null && writtenView.label === "Written by Claude", "a chat with no address says 'Written by Claude' and offers no link");
check(writtenView?.accessibleName === "Written by Claude, Dec 17 at 2:14 pm", "the spoken name for 'written by' keeps the time");
const shareView = chipViewOf([chatRow({ vendor: "chatgpt", url: `https://chatgpt.com/share/${SAMPLE}` })], NOW_OPTIONS);
check(shareView?.url === null && shareView.state === "written", "an address that fails the allowlist is dropped at the chip, even though the server should never send one");
const twoChats = chipViewOf(
  [chatRow({ id: "old", vendor: "claude", url: null, lastAt: "2026-12-10T09:00:00Z" }), chatRow({ id: "new", lastAt: "2026-12-18T09:00:00Z" })],
  NOW_OPTIONS,
);
check(twoChats?.id === "new" && twoChats.vendor === "codex" && twoChats.others === 1, "the chip leads with the chat that wrote most recently and counts the others");
const detail = detailRowsOf(
  [chatRow({ clientName: "Codex on this Mac" }), chatRow({ id: "g", vendor: "chatgpt", url: `https://chatgpt.com/c/${SAMPLE}`, lastAt: "2026-12-16T09:00:00Z" })],
  NOW_OPTIONS,
);
check(detail[0].opensIn === "the Codex app" && detail[0].noun === "Thread" && detail[0].connection === "Codex on this Mac", "Details: a Codex thread opens in the app, is called a thread, and names its connection");
check(detail[1].opensIn === "chatgpt.com" && detail[1].noun === "Chat", "Details: a ChatGPT chat opens on chatgpt.com and is called a chat");

// G2b. Brand, and the one chip's order: a chat with a claim leads, else the last that had the item open.
check(brandOf({ vendor: "codex", clientName: "ChatGPT (OAuth)" }) === "chatgpt" && brandOf({ vendor: "codex", clientName: "Codex on this Mac" }) === "codex" && brandOf({ vendor: "codex", clientName: null }) === "codex", "brand: the ChatGPT app sends Codex's fields, so its connection's name decides; anything else there is Codex");
check(brandOf({ vendor: "claude", clientName: "ChatGPT" }) === "claude" && brandOf({ vendor: "chatgpt", clientName: "Claude" }) === "chatgpt", "brand: a name never overrules an app that identified itself");
check(brandOf({ vendor: "other", clientName: "Gemini" }) === "gemini" && brandOf({ vendor: "other", clientName: "My script" }) === "other" && brandOf({ vendor: "other", clientName: null }) === "other", "brand: an unrecognised app is known only by its connection's name");
const gptRow = (over: Partial<ChatLinkRow>): ChatLinkRow => chatRow({ clientName: "ChatGPT (OAuth)", ...over });
check(chipViewOf([gptRow({})], NOW_OPTIONS)?.label === "Back to ChatGPT chat", "a ChatGPT app chat reads 'Back to ChatGPT chat'");
const openView = chipViewOf([gptRow({ source: "mcp-open" })], NOW_OPTIONS);
check(openView?.role === "open" && openView.label === "Last used in ChatGPT" && openView.url !== null && openView.accessibleName === "Last used in ChatGPT, Dec 17 at 2:14 pm, opens that chat", "a chat that only had the item open says so and still opens", JSON.stringify(openView));
const startView = chipViewOf([gptRow({ source: "mcp-start", url: null, lastAt: "2026-12-18T09:00:00Z" })], NOW_OPTIONS);
check(startView?.role === "author" && startView.label === "Started in ChatGPT" && startView.when.short === "Dec 17, 2:14 pm", "a note started in the chat editor says 'Started in', never 'Written by', and when it was started", JSON.stringify(startView));
const mixed = [
  gptRow({ id: "open-new", source: "mcp-open", lastAt: "2026-12-19T09:00:00Z" }),
  gptRow({ id: "wrote-old", lastAt: "2026-12-10T09:00:00Z" }),
  gptRow({ id: "open-old", source: "mcp-open", lastAt: "2026-12-09T09:00:00Z" }),
];
const mixedView = chipViewOf(mixed, NOW_OPTIONS);
check(mixedView?.id === "wrote-old" && mixedView.others === 2, "the chat that wrote the item leads over a newer one that only had it open, and the others are counted");
check(chipViewOf(mixed.filter((row) => row.source === "mcp-open"), NOW_OPTIONS)?.id === "open-new", "with no writer the chip leads with the most recent open");
check(detailRowsOf(mixed, NOW_OPTIONS).map((row) => row.id).join() === "wrote-old", "'Written by' lists only chats with a claim");
const linked = linkedChatsOf([...mixed, gptRow({ id: "pasted", source: "paste", url: `https://chatgpt.com/share/${SAMPLE}`, lastAt: "2026-12-01T09:00:00Z" })], NOW_OPTIONS);
check(linked.map((chat) => chat.id).join() === "open-new,wrote-old,open-old,pasted", "Links lists every chat, newest first");
check(linked.map((chat) => chat.did).join() === "Had this open,Wrote in this,Had this open,Linked by you" && linked[0].title === "ChatGPT chat", "Links says what each chat did");
check(linked[3].url === null, "Links drops an address that fails the allowlist");

// G2c. The server announces what really happened: the editor's notes are started, never written, by a chat.
const mcpServer = stripComments(readText("lib/domain/mcp/server.ts"));
check(/noteItemUse\(s, itemId, result\.structuredContent\?\.created === true \? "start" : "open", result\)/.test(mcpServer), "garden_open_editor must announce a new note as started and an existing one as opened");
check(/if \(action === "editing"\) noteItemUse\(s, itemId, "write", result\)/.test(mcpServer), "a linked tool must announce a write only when it edits");
const linksPanel = stripComments(readText("components/content/BacklinksPanel.tsx"));
check(!/fetch\([^)]*chat-provenance/.test(linksPanel) && /<ChatLinksSection\b/.test(linksPanel), "the Links view shows chats only through ChatLinksSection and its hook");

// G3. One owner-only door: signed in, switch checked before the read, never cached.
const READER_CALLS = /\b(?:listChatLinks|clearChatLinks|linkChatByUrl)\s*\(/;
const readerFiles: string[] = [];
for (const full of files) {
  const rel = relOf(full);
  if (rel.startsWith(MODULE_DIR)) continue;
  if (READER_CALLS.test(stripComments(readFileSync(full, "utf8")))) readerFiles.push(rel);
}
check(
  readerFiles.length === 1 && readerFiles[0] === "app/api/chat-provenance/[contentId]/route.ts",
  "only the owner-only endpoint may call listChatLinks / clearChatLinks / linkChatByUrl",
  `found: ${readerFiles.join(", ") || "none"}`,
);
for (const rel of readerFiles) {
  const text = stripComments(readText(rel));
  check(/\brequireAuth\s*\(/.test(text), `${rel} reads or clears chat links without requireAuth()`);
  check(/\bsession\.user\.id\b/.test(text), `${rel} does not key the read by the signed-in user`);
  const gate = text.search(/getPlatformSetting\(\s*["']chatProvenance\.show["']\s*\)/);
  const read = text.search(/\blistChatLinks\s*\(/);
  check(gate !== -1 && read !== -1 && gate < read, `${rel} must check the chatProvenance.show switch BEFORE it reads the table`);
  check(/Cache-Control["']?\s*:\s*["'][^"']*\bprivate\b[^"']*\bno-store\b/.test(readText(rel)), `${rel} must answer with Cache-Control: private, no-store`);

  // Each handler on its own: the first handler's checks must not stand in for the others'.
  const handler = (method: string): string => {
    const start = text.search(new RegExp(`export\\s+async\\s+function\\s+${method}\\b`));
    if (start === -1) return "";
    const next = text.slice(start + 1).search(/export\s+async\s+function\s/);
    return next === -1 ? text.slice(start) : text.slice(start, start + 1 + next);
  };
  for (const method of ["GET", "POST", "DELETE"]) {
    const body = handler(method);
    check(body !== "", `${rel} has no ${method} handler`, "the endpoint's shape changed; update this rule");
    check(/\brequireAuth\s*\(/.test(body) && /\bsession\.user\.id\b/.test(body), `${rel}: ${method} must require a signed-in user and key by session.user.id`);
  }
  const post = handler("POST");
  const switchAt = post.search(/getPlatformSetting\(\s*["']chatProvenance\.show["']\s*\)/);
  const classifyAt = post.search(/\bclassifyChatUrl\s*\(/);
  const ownerAt = post.search(/ownerId:\s*session\.user\.id/);
  const linkAt = post.search(/\blinkChatByUrl\s*\(/);
  check(switchAt !== -1 && linkAt !== -1 && switchAt < linkAt, `${rel}: POST must check the chatProvenance.show switch BEFORE it writes`);
  check(classifyAt !== -1 && linkAt !== -1 && classifyAt < linkAt, `${rel}: POST must judge the address with classifyChatUrl BEFORE it writes`);
  check(ownerAt !== -1 && linkAt !== -1 && ownerAt < linkAt, `${rel}: POST must prove the signed-in user owns the item (ownerId: session.user.id) BEFORE it writes`);
}

// G4. The surfaces reach only the pure files, and the browser keeps nothing between accounts.
const PURE_IMPORT = /(?:view|chat-url|identity)-pure$/;
const MODULE_SPECIFIER = /["']([^"']*lib\/domain\/chat-provenance\/[^"']*)["']/g;
for (const full of files) {
  const rel = relOf(full);
  if (!rel.startsWith(UI_DIR) && rel !== "state/chat-provenance-store.ts") continue;
  for (const match of stripComments(readFileSync(full, "utf8")).matchAll(MODULE_SPECIFIER)) {
    check(PURE_IMPORT.test(match[1]), `${rel} imports ${match[1]}: browser code may use only the module's pure view/URL files`);
  }
}
for (const full of files) {
  const rel = relOf(full);
  if (!rel.startsWith(MODULE_DIR) || !rel.endsWith("-pure.ts")) continue;
  // A type-only import is erased at build time, so it cannot drag a server module into a browser bundle.
  const runtime = stripComments(readFileSync(full, "utf8")).replace(/^[ \t]*import\s+type\b[^;]*;/gm, "");
  check(
    !/from\s+["'](?:@\/lib\/database|@prisma\/client|server-only|@\/lib\/core\/logger|@\/lib\/infrastructure)[^"']*["']/.test(runtime),
    `${rel} is a pure file the browser bundles, but it imports a server module`,
  );
}
const browserStore = stripComments(readText("state/chat-provenance-store.ts"));
check(!/\bpersist\b|localStorage|sessionStorage|indexedDB/.test(browserStore), "state/chat-provenance-store.ts must stay in memory only: browser storage is shared by every account that signs in on this browser");
check(/forgetChatProvenanceBrowserState\s*\(/.test(stripComments(readText("state/account-browser-state.ts"))), "sign-out must clear the chat-link store (forgetAccountBrowserState calls forgetChatProvenanceBrowserState)");

// G5. The desktop shell: the one custom-scheme address allowed out, only after its own allowlist agrees.
const bridge = stripComments(readText("desktop/src/main/bridge.ts"));
const caseBody = (name: string): string => {
  const start = bridge.indexOf(`case "${name}"`);
  if (start === -1) return "";
  const next = bridge.indexOf('case "web:', start + 10);
  return bridge.slice(start, next === -1 ? undefined : next);
};
const chatCase = caseBody("web:open-chat-link");
check(chatCase.length > 0, "desktop bridge has no case for web:open-chat-link");
check(/classifyChatUrl\s*\(/.test(chatCase) && chatCase.search(/classifyChatUrl\s*\(/) < chatCase.search(/openExternal\s*\(/), "the shell must run classifyChatUrl() before it hands a chat address to the OS");
check(/openExternal\(\s*chat\.href\s*\)/.test(chatCase), "the shell must open the canonical address the allowlist returned, not the raw string the page sent");
const externalCase = caseBody("web:open-external-url");
check(/\(https\?:\|mailto:\)/.test(externalCase) && !/codex|claude|chatgpt/i.test(externalCase), "web:open-external-url must stay web + mail only: custom schemes go through web:open-chat-link or nowhere");

// G7. The chat link never syncs: a synced table is one whose writes move the Finder cursor and reach the
// person's devices, and this table must stay on the server (D25).
check(!("ContentChatLink" in SYNCED_MODELS), "ContentChatLink must never be in SYNCED_MODELS: a synced table reaches Finder and other devices, and the chat link is private to the server");
check(!/^\s*import\b/m.test(stripComments(readText("lib/domain/sync/synced-models.ts"))), "lib/domain/sync/synced-models.ts is allowed to name the chat-link table only because it is pure data: it must not import anything, or the name there could become a query");
check(typeof NOT_SYNCED.ContentChatLink === "string" && NOT_SYNCED.ContentChatLink.length > 0, "ContentChatLink must be classified in NOT_SYNCED (lib/domain/sync/synced-models.ts), with a reason, or sync:check fails the build");

// G6. "Switch to <app>" (D27): the page names a vendor and nothing else, the shell launches a fixed table
// entry with no URL, and the web copy of the vendor list cannot drift from the desktop one.
for (const vendor of CHAT_APP_VENDORS) {
  const parsed = parseWebToNativeMessage({ type: "web:activate-chat-app", vendor });
  check(parsed !== null && parsed.type === "web:activate-chat-app" && parsed.vendor === vendor, `activate message: ${vendor} must parse`);
}
for (const [label, bad] of [
  ["an unknown vendor", { type: "web:activate-chat-app", vendor: "evil" }],
  ["an object as the vendor", { type: "web:activate-chat-app", vendor: { id: "claude" } }],
  ["no vendor", { type: "web:activate-chat-app" }],
  ["a bundle id in the vendor slot", { type: "web:activate-chat-app", vendor: "com.anthropic.claudefordesktop" }],
  ["a vendor with the wrong case", { type: "web:activate-chat-app", vendor: "Claude" }],
] as const) {
  check(parseWebToNativeMessage(bad) === null, `activate message: ${label} must be dropped`);
}
const stripped = parseWebToNativeMessage({ type: "web:activate-chat-app", vendor: "codex", bundleId: "com.evil.app", url: "https://evil.example", path: "/bin/sh" });
check(
  stripped !== null && Object.keys(stripped).sort().join(",") === "type,vendor",
  "activate message: only the vendor may survive parsing (a page-supplied bundleId, url or path must be dropped)",
);
for (const [vendor, ids] of Object.entries(CHAT_APP_BUNDLE_IDS)) {
  check(ids.length > 0, `chat-app table: ${vendor} has no bundle id`);
  for (const id of ids) check(/^com\.(anthropic|openai)\.[a-z]+$/.test(id), `chat-app table: ${vendor} lists "${id}", which is not an Anthropic or OpenAI bundle id`);
}
const chatAppMain = stripComments(readText("desktop/src/main/chat-app.ts"));
check(/execFile\(\s*"\/usr\/bin\/open"\s*,\s*\[\s*"-b"\s*,\s*bundleId\s*\]/.test(chatAppMain), 'chat-app.ts must launch with execFile("/usr/bin/open", ["-b", bundleId]) and nothing else (no URL, no file argument)');
check(!/\bshell\s*:|\bexec\(|\bspawn\(|openExternal|https?:|codex:\/\/|claude:\/\/|chatgpt:\/\//.test(chatAppMain), "chat-app.ts must not use a shell, spawn, openExternal or any URL: activating an app sends it nothing");
check(/CHAT_APP_BUNDLE_IDS\[vendor\]/.test(chatAppMain), "chat-app.ts must take bundle ids from its own table, keyed by vendor");
const activateCase = caseBody("web:activate-chat-app");
check(activateCase.length > 0, "desktop bridge has no case for web:activate-chat-app");
check(/activateChatApp\(\s*message\.vendor\s*\)/.test(activateCase), "the shell must activate by the parsed vendor name");
check(!/message\.(url|path|bundleId)|openExternal/.test(activateCase), "the activate case must not read a url, path or bundle id from the message or open anything external");
const webActivate = stripComments(readText("components/content/chat-provenance/activateChatApp.ts"));
const webVendors = [...(webActivate.match(/new Set<ChatVendor>\(\[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]).sort().join(",");
check(webVendors === [...CHAT_APP_VENDORS].sort().join(","), `the web vendor list (${webVendors || "none"}) must match the desktop one (${[...CHAT_APP_VENDORS].sort().join(",")})`);
check(/nativeShellHas\(\s*"activate-chat-app"\s*\)/.test(webActivate), 'activateChatApp.ts must show the action only when the shell advertises "activate-chat-app" (a browser tab cannot activate an app without a URL scheme)');
check(!/openExternal|openChatLink|window\.open|location\.href|https?:|codex:\/\/|claude:\/\/|chatgpt:\/\//.test(webActivate), "activateChatApp.ts must never build or open a URL: it sends the vendor name and nothing else");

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
