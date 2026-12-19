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
 * Still to come in P4-3 (the canary through every egress seam: publish, share,
 * export, `.md`/`llms.txt`, MCP reads, search, logs). Until the chip reads the
 * table there is nothing to egress, which is why the skeleton comes first.
 *
 * Runs with no database. Usage: pnpm chat-provenance:check
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  buildCodexThreadUrl,
  chatKeyOf,
  extractChatIdentity,
  vendorFromUserAgent,
} from "../lib/domain/chat-provenance/identity-pure";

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
const SCAN_ROOTS = ["app", "components", "extensions", "lib", "scripts", "server", "state", "desktop", "mobile", "tests"];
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

if (failures > 0) {
  console.error(`\nchat-provenance gate: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`chat-provenance gate: ok (${files.length} files scanned)`);
