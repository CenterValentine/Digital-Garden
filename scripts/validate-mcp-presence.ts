/**
 * AI presence gate (MCP-APPS-PLAN §10.1): while an AI works with a note over
 * MCP, the owner's open tab for that note shows "ChatGPT is reading" or
 * "Claude edited this 20 s ago". The danger is showing it to the wrong person,
 * showing it as a person, showing something stale or that never happened, and
 * a chip that wakes the database or breaks the presence poll.
 *
 *   1. OWNER ONLY. The Redis key is built from the owner's id and a read asks
 *      with the signed-in user's id; ids that are not UUIDs make no key at all.
 *   2. NEVER A PERSON. It travels in its own field of the presence response, the
 *      collaboration code that counts people never reads it, and the tab draws a
 *      square "AI" chip, not a disc.
 *   3. TRUE AND FRESH. Only a call that succeeded is recorded (a refused write is
 *      not "editing"); a record is shown for two minutes at most, never from the
 *      future, newest first, at most three per note; wording matches the action.
 *   4. THE TOOL'S OWN ACTION. Every item-touching tool passes "reading" or
 *      "editing", and it matches its read-only annotation; the card's own status
 *      check and a revert (the page's calls, not an AI at work) record nothing.
 *   5. CHEAP AND QUIET. Redis only, never the database; a failure in Redis never
 *      fails a tool call or the presence poll; the name is one tidy line.
 *
 * Mutation-tested at introduction; see the completion log.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AI_PRESENCE_NOW_SECONDS,
  AI_PRESENCE_TTL_SECONDS,
  MAX_AI_CLIENT_CHARS,
  MAX_AI_PRESENCE_PER_NOTE,
  ageSeconds,
  aiPresenceKey,
  buildAiPresence,
  clientField,
  describeAiPresence,
  freshAiPresence,
  isAiPresenceAction,
  parseAiPresence,
  tidyClient,
  type AiPresence,
} from "@/lib/domain/mcp/ai-presence-pure";

const ROOT = process.env.MCP_PRESENCE_ROOT || process.cwd();

let failures = 0;
function check(pass: boolean, label: string): void {
  if (!pass) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const T0 = new Date("2026-12-14T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const USER = "0b9a1c52-6f0e-4d52-9a67-2f6a0c6a9e11";
const OTHER_USER = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";
const NOTE = "11111111-2222-4333-8444-555555555555";
const rec = (client: string, action: "reading" | "editing", seconds: number): AiPresence => ({ client, action, at: at(seconds).toISOString() });

// ── 1. Owner only ────────────────────────────────────────────────────────────
const key = aiPresenceKey("dg", USER, NOTE);
check(key === `dg:ai-presence:${USER}:${NOTE}`, "the key carries the prefix, the owner and the note");
check(key !== aiPresenceKey("dg", OTHER_USER, NOTE), "another person's key is different, so their AI activity can't be listed");
check(key !== aiPresenceKey("other-db", USER, NOTE), "the database fingerprint is part of the key");
check(aiPresenceKey("dg", USER.toUpperCase(), NOTE.toUpperCase()) === key, "an upper-case id is the same key");
for (const bad of ["", "*", "a:b", "../x", `${NOTE}*`, `${NOTE}:x`, "not-a-uuid", "0b9a1c52-6f0e-4d52-9a67-2f6a0c6a9e1"]) {
  check(aiPresenceKey("dg", USER, bad) === null && aiPresenceKey("dg", bad, NOTE) === null, `a non-UUID id (${JSON.stringify(bad)}) makes no key`);
}

check(aiPresenceKey("dg", USER, ` ${NOTE}\n`) === key && !/[\s*]/.test(key ?? "*"), "padding is trimmed away: the key is the same clean key, with nothing a Redis pattern could use");

// ── 3. True and fresh ────────────────────────────────────────────────────────
check(AI_PRESENCE_TTL_SECONDS === 120 && MAX_AI_PRESENCE_PER_NOTE === 3 && MAX_AI_CLIENT_CHARS === 40 && AI_PRESENCE_NOW_SECONDS === 30, "two minutes, three chips, forty characters, thirty seconds for \"now\"");
check(isAiPresenceAction("reading") && isAiPresenceAction("editing") && !isAiPresenceAction("deleting") && !isAiPresenceAction(undefined) && !isAiPresenceAction("READING"), "an action is reading or editing, exactly");
const built = buildAiPresence({ client: "  ChatGPT\n", action: "editing" }, T0);
check(built.client === "ChatGPT" && built.action === "editing" && built.at === T0.toISOString(), "a record holds the tidy client, the action and the time");
check(Object.keys(built).sort().join() === "action,at,client", "a record has no user or token fields: an AI is not a person");
check(JSON.stringify(parseAiPresence(JSON.stringify(built))) === JSON.stringify(built), "a stored record round-trips");
for (const [label, raw] of [["null", null], ["empty", ""], ["not JSON", "{oops"], ["an array", "[]"], ["a number", "7"], ["no client", JSON.stringify({ action: "reading", at: T0.toISOString() })], ["a bad action", JSON.stringify({ client: "x", action: "deleting", at: T0.toISOString() })], ["a bad time", JSON.stringify({ client: "x", action: "reading", at: "yesterday-ish" })]] as const) {
  check(parseAiPresence(raw) === null, `parseAiPresence treats ${label} as nothing`);
}
check(ageSeconds(rec("x", "reading", -10), T0) === 10 && ageSeconds(rec("x", "reading", 0), T0) === 0 && ageSeconds(rec("x", "reading", 5), T0) === 0, "age counts whole seconds and is never negative");
check(ageSeconds({ client: "x", action: "reading", at: new Date(T0.getTime() - 10_900).toISOString() }, T0) === 10, "age rounds down");

check(describeAiPresence("ChatGPT", "reading", 0) === "ChatGPT is reading" && describeAiPresence("ChatGPT", "reading", 29) === "ChatGPT is reading", "a recent read says \"is reading\"");
check(describeAiPresence("Claude", "editing", 0) === "Claude is editing" && describeAiPresence("Claude", "editing", 29) === "Claude is editing", "a recent edit says \"is editing\"");
check(describeAiPresence("Claude", "editing", 30) === "Claude edited this 30 s ago" && describeAiPresence("Claude", "editing", 59) === "Claude edited this 59 s ago", "an older edit says \"edited this … ago\"");
check(describeAiPresence("ChatGPT", "reading", 45) === "ChatGPT read this 45 s ago", "an older read says \"read this … ago\"");
check(describeAiPresence("Claude", "editing", 60) === "Claude edited this 1 min ago" && describeAiPresence("Claude", "editing", 120) === "Claude edited this 2 min ago", "a minute or more says minutes");

const mixed = freshAiPresence(
  [rec("Old", "reading", -121), rec("Edge", "reading", -120), rec("Recent", "editing", -5), rec("Newest", "reading", -1), rec("Future", "reading", 60), rec("Skew", "reading", 4)],
  T0
);
check(!mixed.some((v) => v.client === "Old"), "a record past two minutes is not shown");
check(freshAiPresence([rec("Edge", "reading", -120)], T0).length === 1 && freshAiPresence([rec("Edge", "reading", -121)], T0).length === 0, "a record exactly two minutes old is still shown, one second older is not");
check(!mixed.some((v) => v.client === "Future"), "a record from the future is not shown");
check(mixed.some((v) => v.client === "Skew" && v.ageSeconds === 0), "a few seconds of clock skew is tolerated");
check(mixed.map((v) => v.client).join() === "Skew,Newest,Recent", "newest first, capped at three");
check(mixed.length === MAX_AI_PRESENCE_PER_NOTE, "at most three chips on one note");
check(mixed.every((v) => Object.keys(v).sort().join() === "action,ageSeconds,client,label"), "what is sent holds only the client, action, age and label");
check(freshAiPresence([], T0).length === 0, "no records, no chips");
check(mixed.find((v) => v.client === "Recent")?.label === "Recent is editing", "the label is built from the action and age");

check(tidyClient("  a\n\tb\u0000c  ") === "a b c", "the name is one tidy line");
check(tidyClient("") === "An AI" && tidyClient("   ") === "An AI" && tidyClient(undefined) === "An AI" && tidyClient(42) === "An AI", "a missing name is \"An AI\"");
check(tidyClient("x".repeat(100)).length === MAX_AI_CLIENT_CHARS && tidyClient("x".repeat(100)).endsWith("…"), "a long name is capped");
check(clientField("ChatGPT") === clientField(" chatgpt ") && clientField("ChatGPT") !== clientField("Claude"), "two tokens with one name are one chip; different names are different chips");

// ── Redis side ───────────────────────────────────────────────────────────────
const store = stripComments(read("lib/domain/mcp/ai-presence.ts"));
check(!/prisma|@\/lib\/database/.test(store), "AI presence never touches the database");
check(/getRedisPublisher\(\)/.test(store) && /syncKeyPrefix\(\)/.test(store), "it uses the shared Redis and the database fingerprint");
check(/aiPresenceKey\(syncKeyPrefix\(\), input\.userId, input\.contentId\)/.test(store), "a write goes to the owner's key for that note");
check(/aiPresenceKey\(prefix, userId, contentId\)/.test(store), "a read asks with the given user's id");
check(/redis\.expire\(key, AI_PRESENCE_TTL_SECONDS\)/.test(store), "a write refreshes the two-minute expiry");
check(/redis\.hset\(key, clientField\(record\.client\), JSON\.stringify\(record\)\)/.test(store), "one field per client name");
check((store.match(/try \{/g) ?? []).length === 2 && (store.match(/catch \(error\)/g) ?? []).length === 2, "both functions catch their own Redis failures");
check(/logger\.warn\(\{ layer: "ai", event: "mcp:ai_presence_write_failed"/.test(store) && /event: "mcp:ai_presence_read_failed"/.test(store), "a failure is logged, not thrown");
check(/if \(!redis\) return;/.test(store) && /if \(!redis \|\| contentIds\.length === 0\) return out;/.test(store), "no Redis means no presence and no error");
check(/return \{\};\s*\}\s*return out;/.test(store), "a failed read returns nothing");
check(/\.filter\(\(entry\): entry is \{ contentId: string; key: string \} => entry\.key !== null\)/.test(store), "ids that make no key are skipped, not queried");
check(/const fresh = freshAiPresence\(records, now\);\s*if \(fresh\.length > 0\) out\[contentId\] = fresh;/.test(store), "only fresh records are returned, through the one freshness rule");

// ── 4. The tool's own action, and where it is recorded ───────────────────────
const server = stripComments(read("lib/domain/mcp/server.ts"));
const notePresence = /function notePresence\([\s\S]*?\n}\n/.exec(server)?.[0] ?? "";
check(/if \(!itemId \|\| !\("content" in result\) \|\| result\.isError === true\) return;/.test(notePresence), "only a successful call that names an item is recorded");
check(/void recordAiPresence\(\{ userId: s\.principal\.userId, contentId: itemId, client: s\.principal\.token\.name, action \}\);/.test(notePresence), "it records the owner, the item, the token's name and the action, without waiting");
const linked = /function withLinkedSession<A>\([\s\S]*?\n}\n/.exec(server)?.[0] ?? "";
const card = /function withCardSession<A>\([\s\S]*?\n}\n/.exec(server)?.[0] ?? "";
check(/action: AiPresenceAction,/.test(linked) && /notePresence\(s, linkedItemId\(args, result\), action, result\);/.test(linked), "withLinkedSession records the item it links");
check(/action: AiPresenceAction,/.test(card) && /notePresence\(s, itemId, action, result\);/.test(card), "withCardSession records the item it shows");
let wired = 0;
for (const chunk of server.split("server.registerTool(").slice(1)) {
  const name = /^\s*"(\w+)"/.exec(chunk)?.[1] ?? "?";
  const annotation = /annotations:\s*(\w+)/.exec(chunk)?.[1] ?? "";
  const wrapper = /(withLinkedSession|withCardSession)\("(\w+)"/.exec(chunk);
  if (!wrapper) {
    if (name === "garden_item_status" || name === "garden_revert_edit") {
      check(!/ai-presence|recordAiPresence/.test(chunk), `${name} (the card's own call) records no presence`);
    }
    continue;
  }
  wired++;
  const want = annotation === "READ" || annotation === "OPEN" ? "reading" : "editing";
  check(wrapper[2] === want, `${name} passes "${want}" (annotation ${annotation}), found "${wrapper[2]}"`);
}
check(wired === 16, `all 16 item-touching tools pass an action (found ${wired})`);
check(/^import \{ recordAiPresence \} from "\.\/ai-presence";/m.test(read("lib/domain/mcp/server.ts")), "the server imports the recorder");

// ── 2. Never a person; owner only on the way out ─────────────────────────────
const route = stripComments(read("app/api/collaboration/presence/route.ts"));
check(/const aiPresenceByContentId = session\s*\?\s*await readAiPresence\(session\.user\.id, accessibleContentIds\)\s*:\s*\{\};/.test(route), "the route reads AI presence for the signed-in user only, for the notes they may see");
check(/presenceByContentId,\s*aiPresenceByContentId,\s*documentStampByContentId,\s*\},/.test(route), "it is sent in its own field, beside the people and the stamp");
check(!/readAiPresence\([^)]*searchParams/.test(route) && !/readAiPresence\(excludeSessionId|readAiPresence\(contentIds/.test(route), "the user id never comes from the request");
const peopleLoop = /for \(const record of records\) \{[\s\S]*?\n    \}\n/.exec(route)?.[0] ?? "";
check(peopleLoop !== "" && !/aiPresence/.test(peopleLoop), "AI presence is not added to the list of people");
for (const consumer of [
  "lib/domain/collaboration/runtime.ts",
  "lib/domain/collaboration/presence-poll.ts",
  "components/content/editor/NoteWindowNodeView.tsx",
  "components/share/SharedContentViewer.tsx",
]) {
  check(!/aiPresence|ai-presence/i.test(read(consumer)), `${consumer} does not count an AI as a collaborator`);
}

const header = stripComments(read("components/content/headers/MainPanelHeader.tsx"));
check(/setAiPresenceByContentId\(result\.data\.aiPresenceByContentId \?\? \{\}\);/.test(header), "the tab strip reads the AI map, and an old server's answer is no AI");
check(/aiPresence=\{aiPresenceByContentId\[tab\.contentId\] \?\? \[\]\}/.test(header), "each tab gets only its own note's AI chips");
check(/if \(sessions\.length === 0 && aiPresence\.length === 0\) return null;/.test(header), "a note with only an AI still shows its chip");
const chips = /\{aiPresence\.map\(\(ai\) => \([\s\S]*?\)\)\}/.exec(header)?.[0] ?? "";
check(chips !== "" && /rounded-md/.test(chips) && !/rounded-full/.test(chips), "an AI is a square chip, never a round person's disc");
check(/aria-label=\{ai\.label\}/.test(chips) && /\{ai\.label\}/.test(chips) && />\s*AI\s*</.test(chips), "the chip says AI and carries what it is doing");
check(!/dangerouslySetInnerHTML|innerHTML/.test(chips), "the label is text, never markup");
check(/setAiPresenceByContentId\(\{\}\);/.test(header), "closing the last tab clears the chips");

if (failures > 0) {
  console.error(`\nmcp:presence:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("mcp:presence:check — an AI's work on a note shows to its owner only, as an AI, while it is true, and never costs a database read or a failed call");
