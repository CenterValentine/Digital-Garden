/**
 * chat:workspaces:check — the in-app chat is TAME with workspaces (owner brief,
 * 2026-12-19), and the tameness is code, not prose.
 *
 * What it pins:
 *   1. The user's open setting decides whether `open_content` exists at all, and
 *      what a call does (offer a button, or open) — with one action per turn.
 *   2. What the model is told never claims a page opened (it can't see it).
 *   3. The prompt names the active workspace only when there is a choice to make,
 *      and never names a hidden one; it says to OFFER first.
 *   4. A description edit is judged against the FULL saved text, needs the user's
 *      approval, keeps the old text, and is cleared by a hand edit.
 *   5. Wiring: the route attaches the tools with the user's setting, the active
 *      workspace rides every send, and the settings copy names what happens.
 *
 * Run: pnpm chat:workspaces:check  (CHAT_WORKSPACES_ROOT=<copy> to mutation-test)
 */
import { readFileSync } from "node:fs";
import { ALL_TOOL_IDS, BASE_TOOL_IDS, TOOL_GROUPS } from "@/lib/domain/ai/tools/metadata";
import { DEFAULT_MCP_CAPABILITIES, MCP_CAPABILITIES } from "@/lib/domain/mcp/capabilities";
import { WORKSPACE_TOOL_IDS } from "@/lib/domain/ai/tools/workspace-metadata";
import { join } from "node:path";
import {
  MAX_AI_DESCRIPTION_CHARS,
  MAX_OPENS_PER_TURN,
  decideChatOpen,
  describeChatOpen,
  describeDescriptionEdit,
  openToolAvailable,
  planDescriptionEdit,
  workspacePromptHint,
} from "@/lib/domain/ai/tools/workspace-tools-pure";
import {
  AI_DESCRIPTION_MAX_CHARS,
  DESCRIPTION_EDITED_BY_AI_KEY,
  DESCRIPTION_PREVIOUS_KEY,
  readAiDescriptionEdit,
  type AiWorkspace,
} from "@/extensions/workplaces/server/ai-visibility-pure";

const ROOT = process.env.CHAT_WORKSPACES_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
function check(ok: boolean, name: string, detail?: string) {
  if (ok) return console.log(`ok   ${name}`);
  failures++;
  console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}

// ── 1. The setting decides ────────────────────────────────────────────────────
check(!openToolAvailable("off") && openToolAvailable("ask") && openToolAvailable("always"), "the open tool exists unless the user chose not to have anything opened");
check(MAX_OPENS_PER_TURN === 1, "one open action per message");
check(decideChatOpen("ask", 0) === "offer", "ask: a call leaves a button, it does not open");
check(decideChatOpen("always", 0) === "open", "always: a call opens");
check(decideChatOpen("off", 0) === "link-off", "off: a call (if one ever reached it) hands over a link");
check(decideChatOpen("ask", 1) === "budget" && decideChatOpen("always", 1) === "budget" && decideChatOpen("always", 7) === "budget", "a second open in one turn is refused, whatever the setting");
check(decideChatOpen("off", 9) === "link-off", "off stays off, even past the budget");

// ── 2. What the model is told ─────────────────────────────────────────────────
const offer = describeChatOpen("offer", "Trip plan", "the workspace \"Travel\"");
const open = describeChatOpen("open", "Trip plan", "Main");
check(/Nothing has opened/.test(offer) && /clicking/.test(offer), "an offer says nothing opened and that the user decides");
check(/can't see/.test(open) && !/is showing now|has opened/.test(open), "an open says it was sent, never that it is showing");
check(/Don't open more|let them ask/.test(describeChatOpen("budget", "", "")), "the budget message tells the model to offer in words");
check(/link instead/.test(describeChatOpen("link-off", "", "")), "off means a link");
check(offer.includes("Trip plan") && offer.includes("Travel"), "the receipt names the item and the workspace");

// ── 3. The prompt hint ────────────────────────────────────────────────────────
const ws = (id: string, name: string, main = false): AiWorkspace => ({ id, name, main, description: null, viewRootId: null, benches: [] });
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
check(workspacePromptHint([], null) === null && workspacePromptHint([ws(A, "Main", true)], A) === null, "fewer than two workspaces: no hint (it would cost tokens for no choice)");
const hint = workspacePromptHint([ws(A, "Main", true), ws(B, "Career")], B) ?? "";
check(hint.includes('"Career"') && /OFFER first/.test(hint) && /only open it when they say yes or have asked/.test(hint) && hint.includes("list_workspaces"), "the hint names the active workspace, says to offer first, and points at the listing");
check((workspacePromptHint([ws(A, "Main", true), ws(B, "Career")], "cccccccc-0000-4000-8000-000000000003") ?? "").includes("Main"), "an active workspace the AI may not see (hidden, unknown) reads as Main, never by name");
check(!hint.includes("Journal"), "a workspace left out of the list is never named");

// ── 4. Description edits ──────────────────────────────────────────────────────
check(planDescriptionEdit("Job hunt", "  Job   hunt ", AI_DESCRIPTION_MAX_CHARS).kind === "unchanged", "the same text (spacing aside) is not an edit");
const long = "x".repeat(AI_DESCRIPTION_MAX_CHARS + 50);
check(planDescriptionEdit(long, "short", AI_DESCRIPTION_MAX_CHARS).kind === "too-long-to-edit", "a saved description longer than the AI is shown is left to the user (an edit would cut it)");
check(planDescriptionEdit(null, "y".repeat(MAX_AI_DESCRIPTION_CHARS + 1), AI_DESCRIPTION_MAX_CHARS).kind === "too-long", "a new description is held to a short label");
const edit = planDescriptionEdit("Job hunt", "Job hunt and résumé", AI_DESCRIPTION_MAX_CHARS);
check(edit.kind === "edit" && edit.previous === "Job hunt" && edit.next === "Job hunt and résumé", "an edit carries the old and the new text");
const said = describeDescriptionEdit("Career", "Job hunt", "Job hunt and résumé");
check(/Before: "Job hunt"/.test(said) && /After: "Job hunt and résumé"/.test(said) && /restore/.test(said), "the model is told the exact before and after, and that the user can restore");
check(readAiDescriptionEdit({ [DESCRIPTION_EDITED_BY_AI_KEY]: true, [DESCRIPTION_PREVIOUS_KEY]: "old" })?.previous === "old" && readAiDescriptionEdit({}) === null, "the AI-edit mark reads back the replaced text, and absent means a hand-written description");

// ── 5. Wiring ─────────────────────────────────────────────────────────────────
const tools = strip(read("lib/domain/ai/tools/workspace-tools.ts"));
check(/openToolAvailable\(ctx\.openMode\)\s*\?\s*opener/.test(tools), "open_content is attached only when the setting allows it");
const openExec = /open_content: tool\(\{[\s\S]*?execute: async[\s\S]*$/.exec(tools)?.[0] ?? "";
check(/decideChatOpen\(ctx\.openMode, opensThisTurn\)/.test(openExec) && openExec.indexOf("decideChatOpen") < openExec.indexOf("prisma"), "the setting and the budget are judged before anything is read or written");
check(/opensThisTurn \+= 1;\s*try \{/.test(openExec), "the budget is spent before the work, so a failed attempt cannot be retried into a loop");
check(/mode: queuedMode/.test(openExec) && /decision === "open" \? "always" : "ask"/.test(openExec), "the queued mode comes from the decision, not from an argument the model supplies");
check(!/force|override/i.test(/open_content: tool\(\{[\s\S]*?inputSchema[\s\S]*?\}\),\s*execute/.exec(tools)?.[0] ?? ""), "no argument lets the model override the user's setting");
check(/update_workspace_description: tool\(\{[\s\S]*?needsApproval: true/.test(tools), "a description edit waits for the user's approval");
const editExec = /update_workspace_description: tool\(\{[\s\S]*?(?=\n  \}\),\n  \};)/.exec(tools)?.[0] ?? "";
check(editExec.indexOf("planDescriptionEdit") > -1 && editExec.indexOf("planDescriptionEdit") < editExec.indexOf("saveAiDescription"), "the edit is judged before it is saved");
check(/findAiDescriptionTarget/.test(editExec) && !/contentWorkspace/.test(tools), "the target comes from the one visibility function; this file reads no workspace rows itself");
check(/loadAiWorkspaces\(ctx\.userId\)/.test(/list_workspaces: tool\(\{[\s\S]*?update_workspace_description/.exec(tools)?.[0] ?? ""), "the listing comes from the one function that drops hidden workspaces");
check(/chooseWorkspace\(visible, workspaceId \?\? ctx\.activeWorkspaceId/.test(tools) && /choice\.kind === "unavailable" \? "main"/.test(tools), "a workspace the AI may not name opens in Main, quietly");

const route = strip(read("app/api/ai/chat/route.ts"));
check(/createWorkspaceTools\(\{[\s\S]*?openMode: resolveAiOpen\(userSettings\.links\?\.aiOpen\)/.test(route), "the route hands the tools the user's setting as it is now");
check(/activeAiWorkspace = aiWorkspaces\.find/.test(route), "the active workspace is believed only if it is one an AI may see");
const fallbackAt = route.indexOf("if (!targetFolderId) targetFolderId = openContentLocationId;");
const wsDefaultAt = route.indexOf("activeAiWorkspace?.viewRootId) targetFolderId");
check(fallbackAt > -1 && wsDefaultAt > fallbackAt, "the workspace's folder is the LAST default for where new notes land");
check(/workspaceHint,\s*\n/.test(route), "the hint reaches the prompt");
const prompt = strip(read("lib/domain/ai/system-prompt.ts"));
check(prompt.indexOf("ctx.workspaceHint") > prompt.indexOf("ctx.viewedContentHint") && prompt.indexOf("ctx.workspaceHint") < prompt.indexOf("ctx.pageContextSection"), "the hint sits in the per-turn tail, before untrusted page text");

const engine = strip(read("lib/domain/ai/use-conversation-engine.ts"));
check((engine.match(/activeWorkspaceId: getActiveWorkspaceIdHint\(\)/g) ?? []).length === (engine.match(/viewedContent: getActiveViewedContentHint\(\)/g) ?? []).length, "every send that carries the viewed note also carries the active workspace");

const page = read("app/(authenticated)/settings/links/page.tsx");
check(!/title: "Ask me"/.test(page) && /Offer, and I click to open/.test(page) && /Open it for me/.test(page) && /Don't open anything/.test(page), "the setting names what happens, not what the AI does");
check(/value:\s*"ask"/.test(page) && /value:\s*"always"/.test(page) && /value:\s*"off"/.test(page), "stored values are unchanged (no migration)");
check(!/Four open as tabs/.test(page) && !/uses tabs for four/.test(page), "the arrangement copy no longer says four items become tabs");

const selector = strip(read("extensions/workplaces/components/WorkspaceSelector.tsx"));
check(/Restore previous/.test(selector) && /keepAiEdit/.test(selector), "Workspace settings offers the old text back, and a hand edit clears the mark");

// ── 6. One family, one settings section (owner call 2026-12-19: workspaces is about presentation) ──
const menu = strip(read("lib/domain/ai/tools/menu.ts"));
for (const id of WORKSPACE_TOOL_IDS) {
  check(new RegExp(`${id}: \\{ family: "workspaces"`).test(menu), `${id} is in the "workspaces" family`);
  check(!(BASE_TOOL_IDS as readonly string[]).includes(id), `${id} is not in the Core settings group`);
}
check(WORKSPACE_TOOL_IDS.length === 3 && ALL_TOOL_IDS.filter((id) => (WORKSPACE_TOOL_IDS as readonly string[]).includes(id)).length === 3, "all three workspace tools are user-configurable exactly once");
check(TOOL_GROUPS.some((g) => g.label === "Workspaces" && WORKSPACE_TOOL_IDS.every((id) => g.ids.includes(id))), "Settings → AI shows a Workspaces section holding them");
check(/workspaces: "Workspaces/.test(menu) && /"workflows",\s*"workspaces"/.test(menu), "the family has a menu label and a place in the order");

// ── 7. The MCP description edit (garden_update_workspace) ───────────────────
const server = strip(read("lib/domain/mcp/server.ts"));
const reg = /"garden_update_workspace",[\s\S]*?withSession\([^\n]*\n/.exec(server)?.[0] ?? "";
check(/requireCapability\(s, "garden:write-workspaces"[^)]*\) \?\? updateWorkspaceForAi/.test(reg), "the grant is checked BEFORE anything is read or written");
check(/annotations: WRITE/.test(reg), "it is annotated as a write, not a read");
check(MCP_CAPABILITIES.includes("garden:write-workspaces") && !DEFAULT_MCP_CAPABILITIES.includes("garden:write-workspaces" as never), "the grant exists and a new token does NOT get it by default");
const mcpWs = strip(read("lib/domain/mcp/tools/workspaces.ts"));
const upd = /export async function updateWorkspaceForAi[\s\S]*$/.exec(mcpWs)?.[0] ?? "";
check(/loadReachableAiWorkspaces\(scope\)/.test(upd) && /findAiDescriptionTarget\(scope\.userId/.test(upd), "the target must be one this token may see (reach + hidden), then the full saved text is read");
check(upd.indexOf("planDescriptionEdit") > -1 && upd.indexOf("planDescriptionEdit") < upd.indexOf("saveAiDescription"), "the edit is judged against the full saved text before it is saved");
check(/saveAiDescription\(scope\.userId, target\.id, edit\.next, edit\.previous\)/.test(upd), "the old text is kept with the new");
check(/describeDescriptionEdit\(/.test(upd), "the AI is told exactly what changed, to pass on");
check(/write-workspaces/.test(read("components/settings/mcp/McpGrantFields.tsx")) && /restore/i.test(/"garden:write-workspaces":[^\n]*/.exec(read("components/settings/mcp/McpGrantFields.tsx"))?.[0] ?? ""), "the grant screen says what it allows, and that the old text can be restored");
check(!/Four open as tabs|four as tabs/.test(server), "the instructions an MCP client reads no longer say four items become tabs");

// ── 8. A description the AI edited shows at once ─────────────────────────────
const chatMessage = strip(read("components/content/ai/ChatMessage.tsx"));
check(/toolName !== "update_workspace_description" \|\| state !== "output-available"/.test(chatMessage) && /refreshWorkspacesNow\(\);/.test(chatMessage) && !/loadWorkspaces\(/.test(/refreshedWorkspacesRef[\s\S]*?\}, \[toolName, state\]\);/.exec(chatMessage)?.[0] ?? ""), "when the AI's description edit lands, the workspace list is refetched by the sync poll's own fetch (never the cold-load path)");
check(/refreshedWorkspacesRef\.current = true/.test(chatMessage), "the refetch runs once per tool call");

// ── 9. An AI's description write must not move the workspace's revision stamp ──
const vis = strip(read("extensions/workplaces/server/ai-visibility.ts"));
const saveFn = /export async function saveAiDescription[\s\S]*$/.exec(vis)?.[0] ?? "";
check(/updateMany\(\{\s*where: \{ id, ownerId: userId, updatedAt: row\.updatedAt \}/.test(saveFn), "the write is guarded on the revision it read (a layout save in between is not clobbered)");
check(/data: \{ settings, updatedAt: row\.updatedAt \}/.test(saveFn), "the write puts the SAME revision back, so the user's next layout save does not 409 and no window reconciles tabs");
check(/written\.count === 1/.test(saveFn) && /attempt < 3/.test(saveFn), "a miss re-reads and retries, and gives up to a plain write rather than lose the edit");

const syncSrc = strip(read("extensions/workplaces/state/workspace-sync.ts"));
check(/export function refreshWorkspacesNow\(\): void \{\s*void fetchAndApply\(\);\s*\}/.test(syncSrc), "the chat's refresh is the sync poll's own loader, exported once (no second channel)");

if (failures > 0) {
  console.error(`\nchat:workspaces:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("chat:workspaces:check — the chat offers before it opens, follows the setting, opens once, and never changes a description unseen");
