/**
 * Scribe gate (SCRIBE-PLAN §6) — pins the pure contracts behind the surface:
 *
 *  1. The directness rule across all eight input combinations (D5): only
 *     ledger-landed + fresh + clean validation writes directly.
 *  2. Ledger matching: exact intent, token overlap, declined-overrides-landed,
 *     and prompt rendering in the `@[Title](id)` link form (P2, P12).
 *  3. The tool allowlist (P3, D10): the never-attached tools stay off it, the
 *     reorganize tools stay on it, and the filter preserves object shape.
 *  4. The `## Scribe` prompt section names only tools that exist (gate 4
 *     covers the system prompt; this covers the Scribe section itself).
 *  5. Receipt parsing round-trips the three sentinels.
 *  6. One blank session at most: a bare create reuses the caller's blank
 *     Scribe session (what counts as bare, what counts as blank, and that the
 *     server's create seam and the sheet's boundary line are wired to it).
 *
 * Run: pnpm scribe:check
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shouldLandDirectly, describeDirectness } from "../lib/domain/ai/scribe/directness";
import {
  findLedgerHit,
  normalizeIntent,
  renderLedgerForPrompt,
  SCRIBE_LEDGER_CAP,
} from "../lib/domain/ai/scribe/ledger";
import { SCRIBE_TOOL_ALLOWLIST, applyScribeToolPolicy } from "../lib/domain/ai/scribe/policy";
import { SCRIBE_ALWAYS_LOADED, SCRIBE_TOOL_RISK } from "../lib/domain/ai/scribe/tool-risk";
import { scribeSection } from "../lib/domain/ai/scribe/prompt";
import { parseScribeAction } from "../lib/domain/ai/scribe/receipts";
import {
  configuredScribeModelIds,
  deriveScribeRungOptions,
  describeScribeCandidate,
  type ScribeCandidateModel,
} from "../lib/domain/ai/scribe/rungs";
import {
  SCRIBE_SUMMARY_CALLS_PER_DAY,
  scribeIncludedModel,
  scribeSummaryWriter,
} from "../lib/domain/ai/scribe/included";
import { ALL_TOOL_IDS, HARNESS_INTERNAL_TOOL_IDS } from "../lib/domain/ai/tools/metadata";
import { MODE_TOOL_IDS, TOOL_MENU } from "../lib/domain/ai/tools/menu";
import type { ScribeLedgerEntry } from "../lib/domain/ai/scribe/types";
import { blankScribeWhere, isBareScribeCreate } from "../lib/features/conversations/blank-session";
import type { CreateConversationInput } from "../lib/features/conversations/types";

let checks = 0;
function ok(cond: boolean, msg: string) {
  checks += 1;
  assert.ok(cond, msg);
}

// ── 1. directness: eight combinations ──────────────────────────────────
for (const ledgerLanded of [false, true]) {
  for (const coverage of ["fresh", "stale", "none"] as const) {
    for (const dryRunClean of [false, true]) {
      const v = shouldLandDirectly({ ledgerLanded, coverage, dryRunClean });
      const expectDirect = ledgerLanded && coverage === "fresh" && dryRunClean;
      ok(v.direct === expectDirect, `directness(${ledgerLanded},${coverage},${dryRunClean}) → ${v.direct}, expected ${expectDirect}`);
      if (!ledgerLanded) ok(v.reason === "first-landing", "first landing names its reason first");
      else if (coverage !== "fresh") ok(v.reason === "context-not-fresh", "stale/none names context");
      else if (!dryRunClean) ok(v.reason === "validation", "dirty dry run names validation");
      else ok(v.reason === undefined, "a direct verdict carries no reason");
      ok(describeDirectness(v).length > 0, "every verdict has a human line");
    }
  }
}

// ── 2. ledger ───────────────────────────────────────────────────────────
const now = Date.now();
const entry = (over: Partial<ScribeLedgerEntry>): ScribeLedgerEntry => ({
  intent: normalizeIntent("add a joke to my joke list"),
  targetId: "11111111-1111-4111-8111-111111111111",
  targetTitle: "Joke List",
  targetType: "data",
  status: "landed",
  at: now,
  ...over,
});
ok(normalizeIntent("  Add 'Pseudo' to my English suffix definitions!! ") === "add pseudo to my english suffix definitions", "normalizeIntent strips punctuation, lowercases, collapses");
ok(findLedgerHit([entry({})], "Add a joke to my joke list")?.targetId === entry({}).targetId, "exact normalized match hits");
ok(findLedgerHit([entry({})], "put this joke in the joke list") !== null, "token overlap (joke, list) hits");
ok(findLedgerHit([entry({})], "what plant is this") === null, "unrelated intent misses");
const declinedNewest = [entry({ status: "declined", at: now + 1 }), entry({})];
ok(findLedgerHit(declinedNewest, "add a joke to my joke list")?.status === "declined", "newest verdict wins — a later decline overrides");
const rendered = renderLedgerForPrompt([entry({})]);
ok(rendered.includes(`@[Joke List](${entry({}).targetId})`), "ledger renders targets as @[Title](id) links");
ok(renderLedgerForPrompt([]).toLowerCase().includes("first landing"), "empty ledger says every landing is a first landing");
ok(SCRIBE_LEDGER_CAP >= 16 && SCRIBE_LEDGER_CAP <= 64, "ledger cap within the settings schema's max");

// ── 3. allowlist ─────────────────────────────────────────────────────────
const classified = new Set<string>([...ALL_TOOL_IDS, ...HARNESS_INTERNAL_TOOL_IDS]);
for (const id of SCRIBE_TOOL_ALLOWLIST) {
  ok(classified.has(id), `allowlisted tool ${id} is a classified tool`);
}
for (const never of ["create_folder", "create_note", "update_note", "apply_diff", "propose_item_iteration", "propose_research_run", "propose_workflow", "create_docx"]) {
  ok(!SCRIBE_TOOL_ALLOWLIST.includes(never), `${never} is never attached to Scribe (no dirty work)`);
}
for (const must of ["search_content", "read_content", "open_scoped_chat", "move_content", "rename_note", "insert_rows", "update_row"]) {
  ok(SCRIBE_TOOL_ALLOWLIST.includes(must), `${must} is on the Scribe allowlist`);
}
const filtered = applyScribeToolPolicy({ search_content: 1, create_note: 2, move_content: 3 });
ok(Object.keys(filtered).join(",") === "search_content,move_content", "applyScribeToolPolicy keeps only allowlisted keys, in order");

// ── 4. prompt section names real tools ───────────────────────────────────
const section = scribeSection({ ledgerText: "Ledger: empty", launchedFrom: { contentId: "x", title: "Recipes" } });
for (const m of section.matchAll(/`([a-z_]+)`/g)) {
  const name = m[1];
  if (!name.includes("_")) continue;
  // `garden_*` are MCP tools; scribe:guard:check proves each label is a real one.
  ok(classified.has(name) || name in SCRIBE_TOOL_RISK, `prompt names a real tool: ${name}`);
}
ok(section.includes("@[Recipes](x)"), "launchedFrom renders as a link");
ok(section.includes("ONLY when the user explicitly asks"), "reorganize-on-request rule present");
ok(section.includes("@[Title](id)"), "link rule present");

// ── 5. receipts round-trip ───────────────────────────────────────────────
const rows = parseScribeAction(JSON.stringify({ text: "Inserted 1 row.", __rowWrites: { tableId: "t", tableTitle: "Joke List", rowIds: ["r1"], operation: "inserted", directness: "direct", link: "@[Joke List](t)" } }));
ok(rows?.kind === "rows" && rows.receipt.rowIds[0] === "r1", "__rowWrites parses");
const reorg = parseScribeAction(JSON.stringify({ text: "Moved", __reorganize: { moves: [{ contentId: "c", title: "N" }], destination: { id: "f", title: "F" }, undo: [{ items: ["c"], to: "root", after: "first" }] } }));
ok(reorg?.kind === "reorganize" && reorg.receipt.moves.length === 1 && reorg.receipt.undo[0]?.to === "root", "__reorganize parses, undo calls included");
const chat = parseScribeAction(JSON.stringify({ text: "Opened", __scopedChat: { conversationId: "c", contentNodeId: "n", title: "T", targetId: "f", targetTitle: "Folder" } }));
ok(chat?.kind === "scopedChat" && chat.receipt.contentNodeId === "n", "__scopedChat parses");
ok(parseScribeAction("plain prose with no sentinel") === null, "prose is not an action");

// ── 6. advertisement: the allowlist is the mode ──────────────────────────
// The route offers CORE + the live modes' tools; everything else waits for a
// summon. The `## Scribe` section names tools, so a Scribe turn must
// advertise every tool it registers (menu.ts comment on MODE_TOOL_IDS).
const scribeMode = new Set(MODE_TOOL_IDS.scribe ?? []);
ok(scribeMode.size > 0, "MODE_TOOL_IDS has a scribe mode");
for (const id of SCRIBE_TOOL_ALLOWLIST) {
  ok(scribeMode.has(id), `scribe mode advertises allowlisted tool: ${id}`);
  ok(id in TOOL_MENU, `allowlisted tool has a menu line: ${id}`);
}
for (const id of scribeMode) {
  ok(SCRIBE_TOOL_ALLOWLIST.includes(id), `scribe mode names only allowlisted tools: ${id}`);
}
for (const m of section.matchAll(/`([a-z_]+)`/g)) {
  const name = m[1];
  if (!name.includes("_")) continue;
  ok(scribeMode.has(name) || SCRIBE_ALWAYS_LOADED.includes(name), `prompt-named tool is advertised on a Scribe turn: ${name}`);
}

// ── included levels: Thinketh's key, never Deep ─────────────────────────
ok(scribeIncludedModel("deep", { SCRIBE_MAIN_API_KEY: "k" }) === null, "Deep never uses the included key");
ok(scribeIncludedModel(undefined, {}) === null, "a turn with no level is not an included turn");
ok(scribeIncludedModel("quick", {})?.modelId === "deepseek-flash" && scribeIncludedModel("quick", {})?.apiKey === undefined, "unset key is reported as unset, with the default model");
ok(scribeIncludedModel("standard", { SCRIBE_MAIN_API_KEY: " k ", SCRIBE_STANDARD_MODEL: "x" })?.modelId === "x", "the environment chooses the model");
ok(scribeIncludedModel("standard", { SCRIBE_MAIN_API_KEY: " k " })?.apiKey === "k", "the key is trimmed");

// ── 7. rung ladder: the user's assignments outrank the catalog ───────────
// (settings.ai.scribe.rungModels — Settings → AI → Scribe models.)
const gw = (id: string, caps: string[] = ["text", "tools", "streaming"]): ScribeCandidateModel => ({
  id,
  name: id,
  capabilities: caps,
});
const sonnet = gw("anthropic/claude-sonnet-4");
const flash = gw("google/gemini-2.5-flash");
const grokMini = gw("xai/grok-3-mini");
const gpt5 = gw("openai/gpt-5"); // no catalog entry (deliberately)
const o1 = gw("openai/o1-mini", ["text", "streaming"]); // catalog: no tools
const gpt4o = gw("openai/gpt-4o"); // catalog: not reasoning
const models = [sonnet, flash, grokMini, gpt5, o1, gpt4o];

const v = (m: ScribeCandidateModel) => describeScribeCandidate(m)!;
ok(v(sonnet).autoRung === "standard", "catalog puts Sonnet 4 on Standard");
ok(v(flash).autoRung === "quick" && v(flash).reasoning, "Gemini 2.5 Flash reasons and lands on Quick");
ok(v(grokMini).autoRung === "standard" && v(grokMini).reasoning, "Grok 3 Mini reasons and lands on Standard");
ok(v(gpt5).autoRung === null && v(gpt5).autoReason === "no-catalog-entry", "an unknown gateway model is not offered automatically, and says why");
ok(v(o1).autoRung === null && v(o1).autoReason === "missing-capability", "o1-mini (no tools) is not offered automatically");
ok(v(gpt4o).autoRung === null && v(gpt4o).autoReason === "not-reasoning", "GPT-4o is not offered automatically");
ok(describeScribeCandidate(gw("no-slash")) === null, "an id without a vendor prefix has no verdict");

const ids = (g: ReturnType<typeof deriveScribeRungOptions>, rung: string) =>
  g.find((x) => x.id === rung)!.options.map((o) => o.modelId).join(",");

const auto = deriveScribeRungOptions(models, null);
ok(ids(auto, "quick") === "google/gemini-2.5-flash", "no config: Quick is the automatic bucket");
ok(ids(auto, "standard").split(",").sort().join(",") === "anthropic/claude-sonnet-4,xai/grok-3-mini", "no config: Standard is the automatic bucket");
ok(!ids(auto, "standard").includes("gpt-5"), "no config: an unknown model is not offered");

const assigned = deriveScribeRungOptions(models, { standard: ["openai/gpt-5", "xai/grok-3-mini"] });
ok(ids(assigned, "standard").startsWith("openai/gpt-5,xai/grok-3-mini"), "assigned models lead their rung, in the user's order (first = default)");
ok(ids(assigned, "standard").includes("anthropic/claude-sonnet-4"), "unnamed models still classify automatically behind them");
ok(ids(assigned, "standard").split(",").filter((x) => x === "xai/grok-3-mini").length === 1, "an assigned model never ALSO appears from the automatic bucket");

const moved = deriveScribeRungOptions(models, { deep: ["anthropic/claude-sonnet-4"] });
ok(ids(moved, "deep") === "anthropic/claude-sonnet-4" && !ids(moved, "standard").includes("sonnet"), "assigning to another rung moves the model out of its automatic rung");

const excluded = deriveScribeRungOptions(models, { excluded: ["anthropic/claude-sonnet-4"] });
ok(!auto.some(() => false) && !ids(excluded, "standard").includes("sonnet") && !ids(excluded, "deep").includes("sonnet"), "Off removes a model from every rung");

const stale = deriveScribeRungOptions(models, { quick: ["openai/gone-model"] });
ok(ids(stale, "quick") === "google/gemini-2.5-flash", "an assigned id the connection no longer lists is skipped, never invented");

const retired = deriveScribeRungOptions([{ ...gpt5, unsupported: true }], { quick: ["openai/gpt-5"] });
ok(ids(retired, "quick") === "", "a provider-retired model is never offered, even when assigned");

ok(configuredScribeModelIds({ quick: ["a"], excluded: ["b"], deep: ["a"] }).size === 2, "configuredScribeModelIds unions every list");
ok(configuredScribeModelIds(null).size === 0, "no config names nothing");

// ── 8. an included turn never spends the user's connection (D13) ────────
// Folder summaries and titles are model calls of their own, outside the turn.
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const chatRoute = source("app/api/ai/chat/route.ts");
const toolRegistry = source("lib/domain/ai/tools/registry.ts");
const gateCalls = [chatRoute, toolRegistry].flatMap((file) =>
  [...file.matchAll(/await ensureFolderContextFresh\(([\s\S]{0,160}?)\);/g)].map((m) => m[1]),
);
ok(gateCalls.length === 2, "both in-turn summary gates are found (the tool and folder mentions)");
ok(gateCalls.every((args) => /\bwriter\b/.test(args)), "every in-turn summary gate is handed the writer");
const mentionCalls = [...chatRoute.matchAll(/(?<!function )buildFolderMentionSection\(([^()]*)\)/g)].map((m) => m[1]);
ok(mentionCalls.length === 3 && mentionCalls.every((args) => /[wW]riter/.test(args)), "every folder mention passes the writer");
ok(/refreshContextOnAccess\(session\.user\.id, contentId, \{\s*writer: summaryWriter/.test(chatRoute), "the background refresh after a turn passes the writer");
ok(/summaryWriter = includedTurn \? await scribeSummaryWriter\(\)/.test(chatRoute), "an included turn takes Scribe's writer");
ok(/writer \? null : await resolvePrimaryRoute\(userId, "studio-metadata"\)/.test(source("lib/domain/ai-context/context-refresh.ts")), "a writer means the user's connection is never looked up");
ok(source("lib/domain/ai-context/gate.ts").includes("writer: options.writer"), "the gate hands the writer on");
ok(/isScribe\s*\?\s*\[\]/.test(source("app/api/conversations/[id]/auto-title/route.ts")), "a Scribe session's title never takes the user's title route");
ok(source("lib/domain/ai/use-conversation-engine.ts").includes("if (isIncludedScribeRung(scribeRung)) return;"), "the composer doesn't pre-warm summaries on an included level");
ok(/const fetchFollowUps = useCallback\([\s\S]{0,700}?isIncludedScribeRung\(scribeRung\)\) return;/.test(source("lib/domain/ai/use-conversation-engine.ts")), "no follow-up suggestions on the user's connection after an included turn");

// ── 6. one blank session at most ───────────────────────────────────────
ok(isBareScribeCreate({ kind: "scribe" }), "a bare Scribe create reuses a blank session");
ok(isBareScribeCreate({ kind: "scribe", snapshotContentNodeIds: [] }), "an empty attachment list is still bare");
ok(!isBareScribeCreate({}), "a create with no kind is a note chat, never a Scribe reuse");
ok(!isBareScribeCreate({ kind: "note_chat" }), "a note chat never reuses a blank Scribe session");
const specificCreates: Array<[string, Partial<CreateConversationInput>]> = [
  ["a seed message", { seedMessage: { text: "hi" } }],
  ["a title", { title: "Plan" }],
  ["a parent", { parentConversationId: "p" }],
  ["a target folder", { targetFolderId: "f" }],
  ["attachments", { snapshotContentNodeIds: ["n"] }],
  ["an origin node", { originContentNodeId: "o" }],
  ["a promoted node", { fromContentNodeId: "c" }],
];
for (const [what, extra] of specificCreates) {
  ok(!isBareScribeCreate({ kind: "scribe", ...extra }), `a Scribe create with ${what} asks for something specific, so it never reuses a blank`);
}
const blank = blankScribeWhere("user-1");
ok(blank.ownerId === "user-1" && blank.kind === "scribe", "a blank session is the caller's own Scribe session");
ok(blank.demoId === null, "a Live Demo's chat is never handed out as the owner's blank session");
ok(blank.deletedAt === null, "a deleted session is never reused");
ok(blank.lastMessageAt === null && blank.title === null, "blank means no message ever and no title");
ok(blank.parentConversationId === null, "a delegated child chat is never reused");
const conversationService = source("lib/features/conversations/service.ts");
const reuseAt = conversationService.indexOf("if (isBareScribeCreate(input))");
ok(reuseAt > 0 && conversationService.indexOf("...blankScribeWhere(userId)", reuseAt) > reuseAt, "createConversation looks for the caller's blank session");
ok(reuseAt < conversationService.indexOf("prisma.conversation.create({"), "...before it inserts a row");
ok(
  /boundary\.previousSessionId !== id/.test(source("components/content/ai/scribe/ScribeSheet.tsx")),
  "reopening the same blank session shows no 'New session' boundary line",
);

void (async () => {
  ok((await scribeSummaryWriter({})) === undefined, "no key means no writer, never a fallback");
  const writer = await scribeSummaryWriter({ SCRIBE_MAIN_API_KEY: "k", SCRIBE_STANDARD_MODEL: "x" });
  ok(writer?.modelId === "deepseek-flash", "summaries use the Quick model, whatever the turn's level");
  ok(writer?.dailyCallCeiling === SCRIBE_SUMMARY_CALLS_PER_DAY, "Thinketh sets the daily ceiling");
  console.log(`scribe:check passed (${checks} checks)`);
})();
