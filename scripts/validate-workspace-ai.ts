/**
 * Workspace AI-visibility gate: what an AI may know about the user's workspaces.
 *
 * Pins what a compiler can't see:
 *
 *   1. THE RULE. A workspace hidden from AI is not listed, with its description;
 *      its workbenches (which carry no settings of their own) go with it; the
 *      default is visible; a malformed value means visible, not hidden-by-accident
 *      in either direction. Descriptions are capped.
 *   2. NO PROBING. "Gone", "archived", "hidden" and "out of reach" are ONE answer
 *      (`unavailable`), so a hidden workspace can't be found by asking for its id
 *      or its name. A name matches only when unambiguous.
 *   3. THE SEAMS. Only `ai-visibility.ts` reads workspace rows on an AI's behalf;
 *      the MCP tool and `garden_open` both go through it (and the token's reach);
 *      the model's `workspaceId` is resolved before it can reach a link, a queue or
 *      a result; nothing in the AI/MCP layers reads `contentWorkspace` directly.
 *   4. THE SETTING. The switch lives under View for every workspace, writes the
 *      key only while hidden, and says that notes are not hidden by it.
 *
 * Run: pnpm workspace:ai:check  (WORKSPACE_AI_ROOT=<copy> to mutation-test)
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  AI_DESCRIPTION_MAX_CHARS,
  aiDescription,
  aiVisibleIds,
  chooseWorkspace,
  isHiddenFromAi,
  readWorkspaceDescription,
  visibleToAi,
  type WorkspaceRow,
} from "@/extensions/workplaces/server/ai-visibility-pure";

const ROOT = process.env.WORKSPACE_AI_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) return console.log(`ok   ${name}`);
  failures++;
  console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";
const A1 = "aaaaaaaa-1111-4000-8000-000000000001";
const B1 = "bbbbbbbb-1111-4000-8000-000000000002";
const F = "ffffffff-0000-4000-8000-000000000001";
const row = (id: string, name: string, extra: Partial<WorkspaceRow> = {}): WorkspaceRow => ({
  id, name, isMain: false, parentWorkspaceId: null, viewRootContentId: null, settings: {}, ...extra,
});
const rows: WorkspaceRow[] = [
  row(A, "Main", { isMain: true, settings: { workspaceDescription: "  Everyday   work " } }),
  row(B, "Career", { viewRootContentId: F, settings: { workspaceDescription: "Job hunt and résumé" } }),
  row(C, "Journal", { settings: { hiddenFromAi: true, workspaceDescription: "private thoughts" } }),
  row(A1, "Resume", { parentWorkspaceId: B, viewRootContentId: F }),
  row(B1, "Hidden bench", { parentWorkspaceId: C, viewRootContentId: F }),
];

// 1. the rule
const listed = visibleToAi(rows);
check("a hidden workspace is not listed", !listed.some((w) => w.id === C));
check("…nor its description anywhere", !JSON.stringify(listed).includes("private thoughts"));
check("…nor its workbenches", !JSON.stringify(listed).includes(B1) && !JSON.stringify(listed).includes("Hidden bench"));
check("visible ones are listed in order, Main included", same(listed.map((w) => w.id), [A, B]));
check("a workbench is listed under its visible parent", same(listed.find((w) => w.id === B)!.benches.map((b) => b.id), [A1]));
check("a bench with no parent row is dropped, never promoted", visibleToAi([row(A1, "Orphan", { parentWorkspaceId: "zzz" })]).length === 0);
check("default is visible", isHiddenFromAi({}) === false && isHiddenFromAi(null) === false && isHiddenFromAi(undefined) === false);
check("only a real true hides (a string or 1 does not)", isHiddenFromAi({ hiddenFromAi: "true" }) === false && isHiddenFromAi({ hiddenFromAi: 1 }) === false && isHiddenFromAi({ hiddenFromAi: true }) === true);
check("descriptions are trimmed and flattened", listed[0].description === "Everyday work");
check("no description is null", row(B, "x").settings && aiDescription({}) === null && readWorkspaceDescription({ workspaceDescription: "   " }) === null && readWorkspaceDescription({ workspaceDescription: 7 }) === null);
check("a long description is capped", (aiDescription({ workspaceDescription: "x".repeat(5000) })?.length ?? 0) === AI_DESCRIPTION_MAX_CHARS);
check("the ids an AI may name are the visible ones and their benches", same([...aiVisibleIds(listed)].sort(), [A, A1, B].sort()));

// 2. no probing
check("nothing named is none", chooseWorkspace(listed, undefined).kind === "none" && chooseWorkspace(listed, "  ").kind === "none");
check("main is main", chooseWorkspace(listed, "main").kind === "main" && chooseWorkspace(listed, " MAIN ").kind === "main");
check("a visible id is found, any case", same(chooseWorkspace(listed, B.toUpperCase()), { kind: "found", id: B, name: "Career" }));
check("a bench is found by id", chooseWorkspace(listed, A1).kind === "found");
check("a visible name is found, any case", same(chooseWorkspace(listed, "career"), { kind: "found", id: B, name: "Career" }));
check("a hidden workspace's id is UNAVAILABLE, same as a made-up one", same(chooseWorkspace(listed, C), chooseWorkspace(listed, "dddddddd-0000-4000-8000-000000000009")) && chooseWorkspace(listed, C).kind === "unavailable");
check("…and its name", chooseWorkspace(listed, "Journal").kind === "unavailable");
check("…and its bench's id", chooseWorkspace(listed, B1).kind === "unavailable");
check("an ambiguous name is not guessed", chooseWorkspace([{ id: B, name: "Same", main: false, description: null, viewRootId: null, benches: [] }, { id: C, name: "same", main: false, description: null, viewRootId: null, benches: [] }], "same").kind === "unavailable");
function same(a: unknown, b: unknown) { return JSON.stringify(a) === JSON.stringify(b); }

// 3. the seams
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    const full = join(ROOT, rel);
    if (statSync(full).isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
  }
  return out;
}
const aiLayers = [...walk("lib/domain/mcp"), ...walk("lib/domain/ai"), ...walk("lib/domain/organizing")];
// `contentWorkspace` AND its siblings (`contentWorkspaceTab`, …): a tab read that skipped the
// loader would list a hidden workspace's tabs, so the word boundary must not stop at the model name.
const readers = aiLayers.filter((file) => /\bcontentWorkspace[A-Za-z]*\b/.test(strip(read(file))));
check("no AI or MCP file reads contentWorkspace (or its Tab/… siblings) directly", readers.length === 0, readers.join(", "));
const loader = strip(read("extensions/workplaces/server/ai-visibility.ts"));
check("the loader judges rows with visibleToAi", /visibleToAi\(await loadRows\(userId\)\)/.test(loader));
check("the loader leaves out archived, dormant and expired rows", /status: "active"/.test(loader) && /dormantAt: null/.test(loader) && /expiresAt/.test(loader));
const tool = strip(read("lib/domain/mcp/tools/workspaces.ts"));
check("the tool lists only what the loader returns", /loadAiWorkspaces\(scope\.userId\)/.test(tool));
check("…inside the token's reach (view root and bench folders)", /scope\.nodeInScope\(workspace\.viewRootId\)/.test(tool) && /scope\.nodeInScope\(bench\.folderId\)/.test(tool));
check("garden_open resolves the model's workspaceId through the same reachable list", /chooseWorkspace\(await loadReachableAiWorkspaces\(scope\), asked\)/.test(tool));
check("…and one that cannot be used opens in Main and says so", /ref: "main"/.test(tool) && /note:/.test(tool));
const open = strip(read("lib/domain/mcp/tools/open.ts"));
const layout = strip(read("lib/domain/mcp/tools/open-layout.ts"));
check("both open paths resolve the workspace before building anything", /resolveOpenWorkspace\(scope, args\.workspaceId\)/.test(open) && /resolveOpenWorkspace\(scope, args\.workspaceId\)/.test(layout));
check("the raw argument is read once per open path, by the resolver, and nowhere else", (open.match(/args\.workspaceId/g) ?? []).length === 1 && (layout.match(/args\.workspaceId/g) ?? []).length === 1 && /layoutUrl\(principal\.origin, ids, plan, workspace\.ref\)/.test(layout));
const results = strip(read("lib/domain/mcp/results.ts"));
const server = strip(read("lib/domain/mcp/server.ts"));
check("a result's link takes its workspace from the result the tool made (re-validated), not from arguments", /function linkedWorkspaceRef\(result: unknown\)[\s\S]*?normalizeWorkspaceRef\(s\.workspaceId\)/.test(results) && !/linkedWorkspaceRef\(args/.test(server));
check("garden_workspaces is registered read-only with no write grant", /"garden_workspaces",[\s\S]*?annotations: READ,[\s\S]*?listWorkspacesForAi\(/.test(server));
check("the instructions teach keeping related items in one workspace, and that hidden ones are not listed", /garden_workspaces lists their workspaces/.test(server) && /hid from AI is simply not listed/.test(server));

// 4. the setting
const selector = strip(read("extensions/workplaces/components/WorkspaceSelector.tsx"));
check("the switch is in the View tab for every workspace (not inside the !isMain block)", /Hide from AI[\s\S]*?checked=\{draftHiddenFromAi\}/.test(selector) && selector.indexOf("Hide from AI") > selector.indexOf("Enable as View"));
check("the key is written only while hidden", /\.\.\.\(draftHiddenFromAi \? \{ \[HIDDEN_FROM_AI_KEY\]: true \} : \{\}\)/.test(selector) && /\[HIDDEN_FROM_AI_KEY\]: _previouslyHidden/.test(selector));
check("it says hiding is not about the notes, and what to use instead", /Its notes are\s+not hidden; mark a note private/.test(selector));
check("the description field says AI can read it", /readable by AI/.test(selector));

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nworkspace-ai: all checks passed");
