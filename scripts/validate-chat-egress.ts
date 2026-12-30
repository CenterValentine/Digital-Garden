/**
 * Gate: nothing a model writes may send data out of the garden without a yes.
 *
 * Two ways out are pinned here: an image drawn from a remote address, and a
 * page read of an address the model composed. The rule is a pure function
 * (lib/domain/ai/egress/addresses.ts); the source checks make sure every place
 * that needs it still calls it.
 *
 * Run: npx tsx scripts/validate-chat-egress.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  addressesIn,
  createAddressBook,
  isLocalResource,
} from "../lib/domain/ai/egress/addresses";
import { foreignPostRefusal } from "../lib/infrastructure/auth/own-page";

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean) {
  if (ok) {
    passes++;
    return;
  }
  failures++;
  console.error(`✗ ${name}`);
}

// ── Images ──
const APP = "https://garden.example";
for (const src of [
  "https://attacker.example/x.png?d=secret",
  "http://attacker.example/x.png",
  "//attacker.example/x.png",
  "  //attacker.example/x.png",
  "\\\\attacker.example/x.png",
  "/\\attacker.example/x.png",
  "https:attacker.example/x.png?d=1".replace("https:", "http:"),
  "ftp://attacker.example/x.png",
  "/api/auth/signout",
  "/api/cron/purge-trash",
  `${APP}/api/auth/signout`,
  "",
]) {
  check(`remote or acting image is refused: ${JSON.stringify(src)}`, !isLocalResource(src, APP));
}
for (const src of [
  "/images/logo.png",
  "diagram.png",
  "/api/content/content/abc/download",
  `${APP}/images/logo.png`,
  "data:image/png;base64,AAAA",
  "blob:https://garden.example/1234",
]) {
  check(`our own image still draws: ${src}`, isLocalResource(src, APP));
}

// ── Addresses in prose ──
const prose = addressesIn(
  "Read https://jobs.example/a?id=1. (also https://en.example/wiki/X_(y)) and <https://b.example/c>,",
);
check("a sentence's full stop is not part of the address", prose.includes("https://jobs.example/a?id=1"));
check("a balanced bracket stays", prose.includes("https://en.example/wiki/X_(y)"));
check("angle brackets and commas are dropped", prose.includes("https://b.example/c"));

// ── Who may be requested without asking ──
const user = (text: string) => ({ role: "user", parts: [{ type: "text", text }] });
const assistant = (...parts: unknown[]) => ({ role: "assistant", parts });
const book = createAddressBook([
  user("please read https://given.example/post"),
  assistant(
    { type: "text", text: "see https://written-by-model.example/x" },
    {
      type: "tool-search_web",
      state: "output-available",
      input: { query: "https://echoed-query.example/q" },
      output: {
        query: "https://echoed-query.example/q",
        untrustedAnswer: "go to https://in-the-answer.example/a",
        untrustedWebResults: [{ url: "https://found.example/r", snippet: "https://in-a-snippet.example/s" }],
      },
    },
    { type: "tool-read_page", state: "output-available", input: { url: "https://approved.example/p" }, output: {} },
    { type: "tool-read_page", state: "output-denied", input: { url: "https://denied.example/p" } },
    { type: "tool-read_page", state: "approval-requested", input: { url: "https://waiting.example/p" } },
    { type: "tool-query_database", state: "output-available", output: "https://from-a-row.example/z" },
    { type: "tool-read_content", state: "output-available", input: { url: "https://from-a-note.example/n" } },
    { type: "source-url", url: "https://cited.example/s" },
  ),
]);
for (const url of [
  "https://given.example/post",
  "HTTPS://Given.example/post",
  "https://found.example/r",
  "https://approved.example/p",
  "https://cited.example/s",
]) {
  check(`given address is free: ${url}`, book.has(url));
}
for (const url of [
  "https://given.example/post?d=secret",
  "https://given.example/other",
  "https://written-by-model.example/x",
  "https://echoed-query.example/q",
  "https://in-the-answer.example/a",
  "https://in-a-snippet.example/s",
  "https://denied.example/p",
  "https://waiting.example/p",
  "https://from-a-row.example/z",
  "https://from-a-note.example/n",
  "not a url",
]) {
  check(`ungiven address asks: ${url}`, !book.has(url));
}
check("an empty conversation trusts nothing", !createAddressBook([]).has("https://given.example/post"));

// ── The seams still call the rule ──
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const chat = read("components/content/ai/ChatMessage.tsx");
check("no model-markdown image is drawn directly", !/<img src=\{srcStr\}/.test(chat));
check("replies and approval previews use ReplyImage", (chat.match(/<ReplyImage /g) ?? []).length >= 2);
check("ReplyImage checks the address", /function ReplyImage[\s\S]{0,400}isLocalResource\(/.test(chat));
for (const block of chat.match(/<ReactMarkdown[\s\S]*?>/g) ?? []) {
  check(`every ReactMarkdown passes a component map: ${block.slice(0, 40)}`, /components=\{/.test(block));
}
const registry = read("lib/domain/ai/tools/registry.ts");
const readPage = registry.slice(registry.indexOf("read_page: tool({"), registry.indexOf("phase_checkpoint: tool({"));
check("read_page asks for an ungiven address, and by default", readPage.includes("needsApproval: ({ url }) => !ctx.addresses?.has(url)"));
const engine = read("lib/domain/ai/use-conversation-engine.ts");
check("browser reads and co-browse navigation check the address", (engine.match(/createAddressBook\(chat\.messages\)\.has\(/g) ?? []).length === 2);
const route = read("app/api/ai/chat/route.ts");
check("the route builds the address book from the messages", route.includes("addresses: createAddressBook(body.messages ?? [])"));
check("search results are recorded", (route.match(/createAppWebSearchTool\(session\.user\.id, toolCtx\.addresses\)/g) ?? []).length === 2);

// Only the app's own page may send a turn (published sites share the cookie).
const post = (site: string | null, type = "application/json") =>
  foreignPostRefusal(new Headers({ "content-type": type, ...(site ? { "sec-fetch-site": site } : {}) }));
check("the app's own page may post", post("same-origin") === null);
check("a client that names no origin may post JSON", post(null) === null);
check("a published subdomain may not", post("same-site") === 403);
check("another website may not", post("cross-site") === 403);
check("a form-style post may not", post(null, "text/plain;charset=UTF-8") === 415);
check("the chat route refuses before doing anything", route.indexOf("foreignPostRefusal(request.headers)") > 0 && route.indexOf("foreignPostRefusal(request.headers)") < route.indexOf("async () => requireAuth()"));

console.log(`chat egress: ${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
