/**
 * `garden_open` gate (MCP-APPS-PLAN §1.5): an AI can ask the user's garden to
 * show them something. The danger is a note opening that the person did not
 * allow, an old request firing later, or a tool claiming it did something it
 * cannot see — so each of those is pinned.
 *
 *   1. THE PERSON'S SETTING DECIDES. Off never queues. Ask and Always queue
 *      only when a garden window is alive to receive them, and carry the
 *      setting as it was when the AI asked, so picking up needs no database.
 *   2. NOTHING FIRES LATE. A request lapses in 10 minutes and is dropped, never
 *      delivered, after that. No window alive means nothing is queued at all.
 *   3. EACH REQUEST GOES TO ONE PAGE, ONCE. Claiming is an `HDEL` whose count
 *      decides the winner; a second ask for the same note replaces the first;
 *      at most five wait; keys carry the database fingerprint and the user.
 *   4. THE TOOL REPORTS REAL OUTCOMES. It says "sent", never "opened"; "off",
 *      "no window", "full" and "unavailable" each end in a link, and each says
 *      why. It writes nothing to the user's content and reads only what is in
 *      the token's reach.
 *   5. ASK MEANS ASK. The page opens a note by itself only for Always; for Ask
 *      the only way to open is the Open button. An id is checked before it is
 *      opened, and the poll is quiet when the page is hidden or idle.
 *   6. ONLY THE SIGNED-IN PAGE CLAIMS. The endpoint is a POST (a stray GET from
 *      another site can't take requests), refuses cross-site, needs a session,
 *      and claims for that session's account only.
 *   7. THE SETTING EXISTS WHERE SETTINGS DO. Values in one place, in the
 *      schema, the defaults and the settings page with an (i).
 *
 * Mutation-tested at introduction; see the completion log.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AI_ACTIVE_TTL_SECONDS,
  MAX_CLIENT_CHARS,
  MAX_PENDING_OPENS,
  MAX_TITLE_CHARS,
  OPEN_REQUEST_TTL_SECONDS,
  POLL_ACTIVE_MS,
  POLL_QUIET_MS,
  WINDOW_ALIVE_TTL_SECONDS,
  aiActiveKey,
  buildOpenRequest,
  decideOpen,
  describeOpenOutcome,
  inboxKey,
  isOpenRequestLive,
  parseOpenRequest,
  pollDelayMs,
  windowAliveKey,
  type LinkReason,
} from "@/lib/domain/mcp/open-inbox-pure";
import { AI_OPEN_VALUES, DEFAULT_AI_OPEN, isAiOpen, resolveAiOpen } from "@/lib/domain/content/open-link-preferences";

const ROOT = process.env.MCP_OPEN_ROOT || process.cwd();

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
const ID = "0b9a1c52-6f0e-4d52-9a67-2f6a0c6a9e11";

// ── 1. The setting decides ───────────────────────────────────────────────────
check(decideOpen("off", true) === "link-off" && decideOpen("off", false) === "link-off", "Off never queues, window or not");
check(decideOpen("ask", false) === "link-no-window" && decideOpen("always", false) === "link-no-window", "no live window means nothing is queued, whatever the setting");
check(decideOpen("ask", true) === "queue" && decideOpen("always", true) === "queue", "Ask and Always queue when a window can receive");
check(JSON.stringify(AI_OPEN_VALUES) === JSON.stringify(["off", "ask", "always"]), "the setting's values are off, ask, always");
check(DEFAULT_AI_OPEN === "ask", "the default asks first");
check(resolveAiOpen(undefined) === "ask" && resolveAiOpen("sometimes") === "ask" && resolveAiOpen(3) === "ask" && resolveAiOpen(null) === "ask", "an unknown or missing stored value is \"ask\", never \"always\"");
check(resolveAiOpen("off") === "off" && resolveAiOpen("always") === "always", "a stored value is honoured");
check(isAiOpen("ask") && !isAiOpen("ASK") && !isAiOpen(undefined), "isAiOpen is exact");

// ── 2. Nothing fires late ────────────────────────────────────────────────────
const req = buildOpenRequest({ contentId: ID, title: "Trip plan", client: "ChatGPT", mode: "ask" }, T0);
check(OPEN_REQUEST_TTL_SECONDS === 600 && req.expiresAt === at(600).toISOString(), "a request lapses 10 minutes after it is asked");
check(isOpenRequestLive(req, at(599)) && !isOpenRequestLive(req, at(600)) && !isOpenRequestLive(req, at(601)), "live until the expiry instant, never after");
check(req.mode === "ask" && req.contentId === ID && req.requestedAt === T0.toISOString(), "the request carries the mode it was asked under");
check(buildOpenRequest({ contentId: ID, mode: "always" }, T0).mode === "always", "an Always request stays Always");
const messy = buildOpenRequest({ contentId: ID, title: "T\n\u0000itle ".repeat(100), client: "c\r\n".repeat(100), mode: "ask" }, T0);
check(messy.title.length <= MAX_TITLE_CHARS && messy.client.length <= MAX_CLIENT_CHARS, "title and client are capped");
check(![messy.title, messy.client].some((t) => /[\u0000-\u001f\u007f]/.test(t)), "control characters never reach a prompt");
check(buildOpenRequest({ contentId: ID, title: "  ", client: "", mode: "ask" }, T0).title === "Untitled" && buildOpenRequest({ contentId: ID, mode: "ask" }, T0).client === "An AI", "a missing title and client have safe defaults");
check(AI_ACTIVE_TTL_SECONDS === 600 && WINDOW_ALIVE_TTL_SECONDS === 150, "an AI stays \"active\" for 10 minutes; a window counts as alive for 2.5");
check(WINDOW_ALIVE_TTL_SECONDS * 1000 > POLL_QUIET_MS, "a window that checks every minute stays \"alive\" between checks");
check(pollDelayMs(true) === POLL_ACTIVE_MS && pollDelayMs(false) === POLL_QUIET_MS && POLL_ACTIVE_MS === 3000 && POLL_QUIET_MS === 60000, "pages check every 3 s while an AI is working and every minute otherwise");

// ── parse, keys ──────────────────────────────────────────────────────────────
check(JSON.stringify(parseOpenRequest(JSON.stringify(req))) === JSON.stringify(req), "a stored request round-trips");
for (const [label, raw] of [["null", null], ["empty", ""], ["not JSON", "{oops"], ["an array", "[]"], ["missing fields", JSON.stringify({ contentId: ID })]] as const) {
  check(parseOpenRequest(raw) === null, `parseOpenRequest treats ${label} as no request`);
}
check(parseOpenRequest(JSON.stringify({ ...req, contentId: "../../etc/passwd" })) === null, "a request for a non-UUID is dropped, not opened");
check(parseOpenRequest(JSON.stringify({ ...req, mode: "off" })) === null && parseOpenRequest(JSON.stringify({ ...req, mode: "whenever" })) === null, "a request can only be ask or always");
check(inboxKey("sync:a", "u1") !== inboxKey("sync:b", "u1") && inboxKey("sync:a", "u1") !== inboxKey("sync:a", "u2"), "the inbox key differs by database fingerprint and by user");
check(new Set([inboxKey("p", "u"), aiActiveKey("p", "u"), windowAliveKey("p", "u")]).size === 3, "inbox, AI-active and window-alive are three different keys");
check(MAX_PENDING_OPENS === 5, "at most five requests wait");

// ── 4. Real outcomes ─────────────────────────────────────────────────────────
const queuedAlways = describeOpenOutcome({ outcome: "queued", mode: "always", title: "Trip plan" });
const queuedAsk = describeOpenOutcome({ outcome: "queued", mode: "ask", title: "Trip plan" });
check(/can't see/.test(queuedAlways) && /don't say it opened/.test(queuedAlways) && /Sent/.test(queuedAlways), "an Always send says it was sent and that the AI can't see it open");
check(/can't see/.test(queuedAsk) && /asks them whether/.test(queuedAsk) && !/opens in/.test(queuedAsk), "an Ask send says the user is asked, and doesn't claim it opens");
const reasons: LinkReason[] = ["off", "no-window", "full", "unavailable"];
const linkTexts = reasons.map((reason) => describeOpenOutcome({ outcome: "link", reason, title: "Trip plan" }));
check(new Set(linkTexts).size === 4, "each reason a request ends in a link has its own words");
check(linkTexts.every((t) => /link below/.test(t)), "every link outcome points at the link");
check(/Don.t open anything/.test(linkTexts[0]) && /No garden window/.test(linkTexts[1]) && /several open requests/.test(linkTexts[2]) && /can't reach/.test(linkTexts[3]), "each reason is named");
check(![queuedAlways, queuedAsk, ...linkTexts].some((t) => /\bhas opened\b|\bwas opened\b(?! ?\))|\bis now open\b/i.test(t.replace("nothing was opened", ""))), "no outcome claims the note opened");

// ── 3. The inbox ──────────────────────────────────────────────────────────────
const store = stripComments(read("lib/domain/mcp/open-inbox.ts"));
const keyCalls = store.match(/\b(inboxKey|aiActiveKey|windowAliveKey)\(/g) ?? [];
const prefixed = store.match(/\b(inboxKey|aiActiveKey|windowAliveKey)\(syncKeyPrefix\(\),/g) ?? [];
check(keyCalls.length >= 6 && keyCalls.length === prefixed.length, "every key the store builds starts from syncKeyPrefix()");
check(/const removed = await redis\.hdel\(key, field\);\s*if \(removed !== 1\) continue;/.test(store), "claiming is an HDEL whose count decides the one winner");
check(/isOpenRequestLive\(request, now\)/.test(store) && /request\.contentId === field/.test(store), "an expired or mismatched request is dropped, never delivered");
check(/hexists\(key, request\.contentId\)/.test(store) && /hlen\(key\)\) >= MAX_PENDING_OPENS/.test(store), "a second ask for a note replaces the first; the inbox is capped");
check(/redis\.expire\(key, OPEN_REQUEST_TTL_SECONDS\)/.test(store), "the inbox itself lapses");
check((store.match(/"EX"/g) ?? []).length === 2, "the AI-active flag and the window stamp both expire");
check(!/\bthrow\b/.test(store) && !/prisma/.test(store), "the store never throws into a tool and never touches the database");
check((store.match(/if \(!redis\) return/g) ?? []).length === 6, "every operation degrades without Redis");

// ── 4b. The tool ──────────────────────────────────────────────────────────────
const tool = stripComments(read("lib/domain/mcp/tools/open.ts"));
const iScope = tool.indexOf("scope.nodeInScope(id)");
const iFind = tool.indexOf("prisma.contentNode.findFirst");
const iSettings = tool.indexOf("getUserSettings(");
const iQueue = tool.indexOf("enqueueOpen(");
check(iScope > 0 && iScope < iFind && iFind < iSettings && iSettings < iQueue, "reach, then the item, then the setting, then the queue — in that order");
check(/ownerId: scope\.userId, deletedAt: null/.test(tool), "only the user's own, undeleted items");
check(/resolveAiOpen\(settings\.links\?\.aiOpen\)/.test(tool), "the person's setting is read for every ask");
check(/mode === "off" \? false : await isWindowAlive\(scope\.userId\)/.test(tool), "Off doesn't even look for a window");
check(/decision === "link-off"\) return asLink\("off"\)/.test(tool) && /decision === "link-no-window"\) return asLink\("no-window"\)/.test(tool), "Off and no-window end in a link before anything is queued");
check(/queued !== "queued"\) return asLink\(queued === "full" \? "full" : "unavailable"\)/.test(tool), "a full or unavailable inbox ends in a link");
check(/buildOpenRequest\(\s*\{[^}]*\bmode: queuedMode\b[^}]*\},\s*new Date\(\)\s*\)/.test(tool), "the queued request carries the mode the user had set (not a fixed one)");
check(/buildOpenRequest\(\s*\{[^}]*\bworkspaceId: workspace\.ref\b[^}]*\}/.test(tool), "…and the workspace the AI chose, as resolved (never the raw argument)");
const resolveAt = tool.indexOf("resolveOpenWorkspace(scope, args.workspaceId)");
check(resolveAt > tool.indexOf("deletedAt: null") && resolveAt < tool.indexOf("getUserSettings(scope.userId)") && resolveAt < tool.indexOf("enqueueOpen("), "the workspace is resolved after reach and the item, before the setting is read or anything is queued");
check(/workspace\.note/.test(tool) && /workspaceId: workspace\.ref/.test(tool), "a workspace that could not be used is SAID, and the resolved one rides in the result so the link is built from it");
check(!/prisma\.\w+\.(create|update|delete|upsert)|writeNoteContent|createRows/.test(tool), "garden_open writes nothing to the user's content");
check(!/outcome:\s*"opened"/.test(tool), "the tool never reports \"opened\"");
const server = stripComments(read("lib/domain/mcp/server.ts"));
const reg = server.match(/"garden_open",[\s\S]*?\n  \);/)?.[0] ?? "";
check(reg !== "" && /annotations:\s*OPEN\b/.test(reg) && /withLinkedSession\(/.test(reg), "garden_open is registered with its own annotations and returns the item's link");
check(/const OPEN = \{ readOnlyHint: false, destructiveHint: false, idempotentHint: true/.test(server), "its annotations are honest: not read-only, not destructive, idempotent");
check(!/requireCapability\(/.test(reg), "it needs no write grant: it changes no content, and reach is checked in the tool");
check(/never that the item opened/.test(reg), "the description tells the assistant it can't see the item open");
check(/if \(!s\) return UNAUTHENTICATED as CallToolResult;\s*void markAiActive\(s\.principal\.userId\);\s*return fn\(s, args, ctx\);/.test(server), "an unauthenticated request never marks an AI active, and marking never delays or fails the call");
check(/garden_open \(only when the user asked to be shown something\)/.test(server), "the instructions say when to use it, and when not to");

// ── 6. The endpoint ───────────────────────────────────────────────────────────
const route = stripComments(read("app/api/open-requests/route.ts"));
check(/export async function POST\b/.test(route) && !/export (async )?function (GET|PUT|PATCH|DELETE|HEAD)\b/.test(route), "the endpoint is a POST and nothing else");
check(/sec-fetch-site/.test(route) && /=== "cross-site"/.test(route), "a cross-site request is refused");
check(/getCurrentSession\(\)/.test(route) && /if \(!session\) return fail\(401/.test(route), "no session, no claim");
check(/const userId = session\.user\.id;/.test(route) && /claimOpens\(userId\)/.test(route) && /stampWindowAlive\(userId\)/.test(route), "it claims and stamps for the signed-in account only");
check(/contentId: r\.contentId, title: r\.title, client: r\.client, mode: r\.mode/.test(route), "the page is told only what it needs to open or ask");
check(!/prisma/.test(route), "the check itself never reads the database");

// ── 5. The page ───────────────────────────────────────────────────────────────
const hook = stripComments(read("lib/features/content/use-ai-open-requests.ts"));
check((hook.match(/openNow\(contentId, request\.workspaceId, request\.title\)/g) ?? []).length === 2, "a note is opened in exactly two places: the Always branch and the Open button");
check(/if \(request\.mode === "always"\) \{\s*openNow\(contentId, request\.workspaceId, request\.title\);\s*return;\s*\}/.test(hook), "only Always opens without a click");
check(/action: \{ label: "Open", onClick: \(\) => openNow\(contentId, request\.workspaceId, request\.title\) \}/.test(hook), "Ask shows a prompt whose Open button is the only way in");
check(/normalizeContentId\(request\.contentId\)/.test(hook) && /if \(!contentId\) return;/.test(hook), "an id is validated before it is opened");
check(!/whenHidden:\s*"run"|whenIdle:\s*"run"|keepAliveWhile/.test(hook), "the poll stays quiet while the page is hidden or idle");
check(/placementOpenOptions\(/.test(hook) && /requestOpenContent\(/.test(hook), "an AI's open lands where the person's \"Where in the app\" choice says, through the normal open router");
check(/toast\(`\$\{request\.client\} wants to open “\$\{request\.title\}”`/.test(hook), "the prompt names who is asking and what");
check(/useAiOpenRequests\(\);/.test(read("components/content/MainPanelWorkspace.tsx")), "the workspace mounts the hook");

// ── 7. The setting exists ─────────────────────────────────────────────────────
const validation = read("lib/features/settings/validation.ts");
check(/aiOpen:\s*z\.enum\(AI_OPEN_VALUES\)\.optional\(\)/.test(validation), "the settings schema validates aiOpen");
check(/aiOpen:\s*DEFAULT_AI_OPEN/.test(validation), "DEFAULT_SETTINGS carries the default");
const page = read("app/(authenticated)/settings/links/page.tsx");
for (const value of AI_OPEN_VALUES) check(new RegExp(`value:\\s*"${value}"`).test(page), `the settings page offers "${value}"`);
const rowTag = /<SettingRow\s+label="When an AI wants to show you a note"[\s\S]*?>/.exec(page)?.[0] ?? "";
check(/\binfo=/.test(rowTag), "the setting carries an (i) explanation");
check(/setLinksSettings\(\{ aiOpen: next \}\)/.test(page), "changing it sends only its own delta");

if (failures > 0) {
  console.error(`\nmcp:open:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("mcp:open:check — an AI can ask to show a note only as far as the person allowed; nothing fires late, twice or unasked; and the tool says what it sent, never that it opened");
