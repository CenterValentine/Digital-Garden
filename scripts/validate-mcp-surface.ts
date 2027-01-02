/**
 * CI gate: the garden's MCP server surface (MCP-DATABASE-REACH-PLAN §6, §8.3).
 *
 * Pins, without a database or a server:
 *   A. SCHEMAS — every tool input is a flat object: no top-level union, no
 *      lazy/recursive schema, a description on every property (the subset
 *      every vendor's client converts the same way).
 *   B. REGISTRATION — every tool in the plan is registered with annotations;
 *      read tools are read-only; each write tool checks its capability before
 *      doing anything; delete is marked destructive and gated by the table
 *      policy with elicitation; the ChatGPT aliases exist; the instructions
 *      name the issue tool and the fence rule.
 *   C. ONE WRITE PATH — inserts and updates go through chat's exported
 *      functions; notes go through writeNoteContent with the shrink guard ON;
 *      reads render through the registered private-content seam.
 *   D. AUTH — the route requires a bearer token through the one verifier.
 *
 * Mutation-tested at introduction (2026-10-13) — see the PR body.
 *
 * Usage: pnpm mcp:surface:check
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import * as schemas from "../lib/domain/mcp/schemas";
import { READ_TOOLS as UNGRANTED_TOOLS, TOOL_GRANTS } from "../lib/domain/mcp/tool-grants";
import { MCP_TOOL_NOTES } from "../components/settings/mcp/mcp-tool-notes";

let failures = 0;
function check(ok: boolean, message: string): void {
  if (ok) return;
  failures += 1;
  console.error(`✗ ${message}`);
}
function src(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

// ── A. schemas ────────────────────────────────────────────────────────

function describedDeep(s: z.ZodTypeAny): boolean {
  let cur: z.ZodTypeAny | undefined = s;
  for (let i = 0; i < 6 && cur; i += 1) {
    if (cur.description) return true;
    const def = (cur as { def?: { innerType?: z.ZodTypeAny; in?: z.ZodTypeAny } }).def;
    cur = def?.innerType ?? def?.in;
  }
  return false;
}

const TOOL_SCHEMAS = Object.entries(schemas).filter(([k, v]) => k.endsWith("Input") && v instanceof z.ZodObject) as Array<[string, z.ZodObject<z.ZodRawShape>]>;
check(TOOL_SCHEMAS.length >= 17, `schemas: at least 17 tool input schemas exported (found ${TOOL_SCHEMAS.length})`);
for (const [name, schema] of TOOL_SCHEMAS) {
  const shape = schema.shape;
  for (const [key, field] of Object.entries(shape)) {
    check(describedDeep(field as z.ZodTypeAny), `schemas: ${name}.${key} has a description`);
    const typeName = (field as { def?: { type?: string } }).def?.type;
    check(typeName !== "lazy", `schemas: ${name}.${key} is not recursive`);
  }
}
for (const [name, schema] of TOOL_SCHEMAS) {
  const t = (schema as { def?: { type?: string } }).def?.type;
  check(t === "object", `schemas: ${name} is a flat object at the top level (got ${t})`);
}

// ── B. registration ───────────────────────────────────────────────────

const server = src("lib/domain/mcp/server.ts");
const READ_TOOLS = ["garden_search", "garden_list_tree", "garden_workspaces", "garden_find_clutter", "garden_review_stats", "garden_flashcard_decks", "garden_read", "garden_query_rows", "garden_chats_search", "garden_chat_read", "search", "fetch", "garden_demo_files", "garden_demo_read", "garden_demo_search", "garden_demo_render", "garden_demo_check", "garden_dependency_status", "garden_n8n_read", "garden_n8n_runs", "garden_item_status", "garden_theme_read", "garden_review_flashcards", "garden_load_editor"];
// Shows the user something in their garden (P6): not read-only, but it changes no content and needs no
// write grant — reach is checked in the tool and the person's own setting decides (mcp:open:check pins that).
const UI_TOOLS = ["garden_open"];
const WRITE_TOOLS: Record<string, string> = {
  garden_insert_rows: "garden:write-rows",
  garden_update_rows: "garden:write-rows",
  garden_delete_rows: "garden:delete-rows",
  garden_write_note: "garden:write-files",
  // The edit card's Revert: app-only (cards:check pins that), same grant as writing notes.
  garden_revert_edit: "garden:write-files",
  garden_open_editor: "garden:write-files",
  garden_save_editor: "garden:write-files",
  garden_write_code: "garden:write-files",
  garden_upload_file: "garden:write-files",
  garden_create_folder: "garden:write-files",
  garden_insert_block: "garden:write-files",
  garden_update_block: "garden:write-files",
  garden_update_ai_context: "garden:write-files",
  garden_change_columns: "garden:write-schema",
  garden_update_workspace: "garden:write-workspaces",
  garden_organize_flashcards: "garden:organize-flashcards",
  garden_create_flashcards: "garden:write-flashcards",
  garden_edit_flashcard: "garden:write-flashcards",
  garden_delete_flashcard: "garden:delete-flashcards",
  garden_move_items: "garden:organize",
  garden_rename_items: "garden:organize",
  // Isolated from organizing: a token that may tidy cannot throw anything away.
  garden_trash_items: "garden:trash",
  garden_restore_items: "garden:trash",
  garden_rename_columns: "garden:rename-delete-columns",
  garden_delete_columns: "garden:rename-delete-columns",
  garden_record_sitting: "garden:write-rows",
  garden_record_phase: "garden:write-rows",
  garden_report_issue: "garden:report-issues",
  // Live Demos (LIVE-DEMOS-PLAN §14.3): publishing makes a site public, so its own grant.
  garden_demo_edit: "garden:demos",
  garden_demo_write: "garden:demos",
  garden_demo_delete: "garden:demos",
  garden_demo_create: "garden:demos",
  garden_demo_publish: "garden:demos",
  garden_demo_data: "garden:demos",
  // Starts a paid machine: its own grant on top of garden:demos (D16; both checked in demos:tools:check).
  garden_demo_run: "garden:demos",
  // Asking only — approval is a person in the admin panel (§16.3, demos:deps:check).
  garden_dependency_request: "garden:demos",
  // n8n Flows run code on the home server: their own grant (N8N-FOR-USERS-PLAN §0 step 6).
  garden_n8n_edit: "garden:workflows",
  garden_n8n_create: "garden:workflows",
  // Site themes: publishing changes a public site (PUBLISHED-THEMES-PLAN §8).
  garden_theme_create: "garden:themes",
  garden_theme_write: "garden:themes",
  garden_theme_image: "garden:themes",
  // Not read-only: it makes a shareable preview link and records that the draft was seen.
  garden_theme_preview: "garden:themes",
  garden_theme_publish: "garden:themes",
  garden_grade_flashcard: "garden:review-flashcards",
};

function toolBlock(name: string): string | null {
  const start = server.indexOf(`"${name}",`);
  if (start < 0) return null;
  const next = server.indexOf("server.register", start + 1);
  return server.slice(start, next === -1 ? undefined : next);
}

for (const name of [...READ_TOOLS, ...UI_TOOLS, ...Object.keys(WRITE_TOOLS)]) {
  const block = toolBlock(name);
  check(block !== null, `registration: ${name} is registered`);
  if (!block) continue;
  check(/annotations:/.test(block), `registration: ${name} carries annotations`);
}
for (const name of READ_TOOLS) {
  const block = toolBlock(name) ?? "";
  check(/annotations: READ/.test(block), `registration: ${name} is annotated read-only`);
  // Some reads carry a grant of their own: chats, site themes and flashcards. The note
  // editor loads only for a connection that may also save.
  check(!/requireCapability\(/.test(block) || name === "garden_load_editor" || /garden:read-chats|garden:themes|garden:read-flashcards|garden:review-flashcards/.test(block), `registration: ${name} needs no write capability`);
}
for (const [name, cap] of Object.entries(WRITE_TOOLS)) {
  const block = toolBlock(name) ?? "";
  check(new RegExp(`requireCapability\\(s, "${cap}"`).test(block), `registration: ${name} checks "${cap}" first`);
  check(!/annotations: READ/.test(block), `registration: ${name} is not marked read-only`);
}
for (const name of UI_TOOLS) {
  const block = toolBlock(name) ?? "";
  check(/annotations: OPEN\b/.test(block), `registration: ${name} carries the UI-only annotations`);
  check(!/annotations: READ/.test(block) && !/annotations: DESTRUCTIVE/.test(block), `registration: ${name} is neither read-only nor destructive`);
  check(!/requireCapability\(/.test(block), `registration: ${name} needs no write capability`);
}
check(/annotations: DESTRUCTIVE/.test(toolBlock("garden_delete_rows") ?? ""), "registration: garden_delete_rows is marked destructive");
check(/annotations: DESTRUCTIVE/.test(toolBlock("garden_trash_items") ?? ""), "registration: garden_trash_items is marked destructive");
for (const name of ["garden_chats_search", "garden_chat_read"]) {
  check(/requireCapability\(s, "garden:read-chats"/.test(toolBlock(name) ?? ""), `registration: ${name} checks garden:read-chats`);
}
// The listing hides tools a token can't run (tool-grants.ts). Table and check must
// name the same grants: a grant missing from the table lists a tool that always
// refuses; an extra one hides a tool the token could use.
const registered = [...server.matchAll(/registerTool\(\s*"([a-z0-9_]+)",/g)].map((m) => m[1]);
check(registered.length >= 50, `grants: found the registrations (${registered.length})`);
for (const name of registered) {
  const checked = [...(toolBlock(name) ?? "").matchAll(/requireCapability\(s, "(garden:[a-z-]+)"/g)].map((m) => m[1]).sort();
  check(JSON.stringify(checked) === JSON.stringify([...(TOOL_GRANTS[name] ?? [])].sort()), `grants: ${name} is listed for the grants it checks (checks ${checked.join(", ") || "none"}; table says ${(TOOL_GRANTS[name] ?? []).join(", ") || "none"})`);
}
const ungranted = registered.filter((name) => !(name in TOOL_GRANTS)).sort();
check(JSON.stringify(ungranted) === JSON.stringify([...UNGRANTED_TOOLS].sort()), `grants: READ_TOOLS is exactly the tools that need no grant (registered: ${ungranted.join(", ")})`);
check(JSON.stringify(Object.keys(MCP_TOOL_NOTES).sort()) === JSON.stringify([...registered].sort()), "permission form: every registered tool, and nothing else, has a line in mcp-tool-notes.ts");
for (const [name, note] of Object.entries(MCP_TOOL_NOTES)) check(note.length > 0 && note.length <= 90, `permission form: ${name}'s line fits (${note.length} of 90 characters)`);
for (const name of Object.keys(TOOL_GRANTS)) check(registered.includes(name), `grants: ${name} in the table is a registered tool`);
check(/SERVER_INSTRUCTIONS = `[\s\S]*garden_report_issue[\s\S]*`/.test(server), "registration: the instructions name garden_report_issue");
check(/SERVER_INSTRUCTIONS = `[\s\S]*dg-block[\s\S]*`/.test(server), "registration: the instructions carry the fence rule");
// #366: choose a native block over prose, and report a write that worked but missed the intent. The
// trigger is stated in three places (instructions, tool description, prompt) and they must agree.
check(/SERVER_INSTRUCTIONS = `[\s\S]*garden_insert_block is listed[\s\S]*native block[\s\S]*`/.test(server), "registration: the instructions point clients at the native block catalog (#366)");
check(/SERVER_INSTRUCTIONS = `[\s\S]*missed the user's intent[\s\S]*garden_report_issue[\s\S]*`/.test(server), "registration: the instructions' report trigger covers a write that missed the intent (#366)");
check(/"garden_report_issue",[\s\S]*?a write missed the user's intent/.test(server), "registration: garden_report_issue's description carries the same trigger (#366)");
check(/missed the user's intent/.test(src("lib/domain/mcp/prompts.ts")), "registration: the report-garden-issue prompt carries the same trigger (#366)");
for (const template of ["garden://note/{id}", "garden://file/{id}", "garden://database/{id}", "garden://database/{id}/view/{viewId}", "garden://row/{tableId}/{rowId}"]) {
  check(server.includes(template), `registration: resource template ${template}`);
}
check(/registerPrompt\(\s*"report-garden-issue"/.test(server) && /registerPrompt\(\s*"charter"/.test(server), "registration: both prompts exist");

// ── C. one write path, one read seam ──────────────────────────────────

const data = src("lib/domain/mcp/tools/data.ts");
check(/applyRowInserts\(/.test(data) && /applyRowUpdates\(/.test(data), "writes: rows go through chat's exported insert and update paths");
check(!/prisma\.dataRow\.(create|update|updateMany|delete|deleteMany)\(/.test(data), "writes: the MCP data module never writes rows through Prisma directly");
const del = data.slice(data.indexOf("export async function deleteRows"));
check(/readAiPolicy\(table\.aiPolicy\)/.test(del), "delete: the table policy decides");
check(/"deny"/.test(del) && /inputRequired\(/.test(del), "delete: deny refuses; confirm elicits through inputRequired (the SDK's shim carries it to 2025-era clients)");
check(!/elicitInput\(/.test(del) && !/mcpReq as \{ era/.test(del), "delete: no hand-rolled legacy branch — the request context has no era field, so that branch was dead");
check(/ask\.canElicit/.test(del) && /splitRowsByAuthorship\(/.test(del), "delete: asks only a client that declared elicitation; otherwise deletes the assistant's own rows and holds the user's");
check(/held/.test(del) && /ownRowsOnly/.test(del), "delete: the result names held rows and says when no confirmation was needed");
check(/function clientCanElicit/.test(server) && /CLIENT_CAPABILITIES_META_KEY/.test(server) && /getClientCapabilities\(\)/.test(server), "registration: elicitation capability is read from the envelope (2026 era) or initialize (2025 era), never discovered by throwing");
check(/insertRows\(s\.scope, s\.principal, args\)/.test(server) && /kind: "mcp"/.test(data), "insert: rows are stamped as MCP-drafted with the token as the ref");
check(/softDeleteRows\(/.test(del), "delete: soft delete only");

const files = src("lib/domain/mcp/tools/files.ts");
const noteFn = files.slice(files.indexOf("export async function writeNote"), files.indexOf("export async function writeCode"));
check(/writeNoteContent\(/.test(noteFn) && /destructiveApproved: false/.test(noteFn), "notes: writes go through writeNoteContent with the shrink guard on");
check(/createNoteFromMarkdown\(/.test(noteFn), "notes: creation goes through the shared service");
check(!/prisma\.notePayload\.(update|upsert|create)\(/.test(files), "notes: the MCP files module never writes NotePayload directly");
// Every item has a sidecar notes panel; a `["note"]` filter here was the
// chat tool's old "you can't update this chat's notes" bug, and the MCP
// copy had it until the owner's first database smoke (2026-10-13).
check(!/ownedNode\(scope, input\.id, \[/.test(noteFn), "notes: garden_write_note accepts any owned item, not only notes (the notes panel of a database, folder, file or chat)");
// A collaborative save stamps only the payload row; a compare-and-set keyed
// on ContentNode.updatedAt passed for a second writer (owner's smoke,
// 2026-10-13). The stamp every read reports and every expect compares is the
// content stamp.
const ownedFn = files.slice(files.indexOf("async function ownedNode"), files.indexOf("async function stampAfter"));
check(/updatedAt: contentUpdatedAt\(node\)/.test(ownedFn) && /PAYLOAD_STAMP_SELECT/.test(ownedFn), "writes: the node every write compares expectUpdatedAt against carries the content stamp (payload rows included), not the node row");
check(/NOTES/.test(server) && /AI CONTEXT/.test(server), "instructions: the two text slots and the default between them are stated");

const read = src("lib/domain/mcp/tools/read.ts");
check(/renderNoteForMcp\(/.test(read), "reads: notes render through the MCP seam");
check(/## Notes/.test(read) && /structured\.notes = /.test(read), "reads: a non-note item's read shows its notes panel, filled or empty, as a slot distinct from AI context");
check(/contentUpdatedAt\(/.test(read) && !/updatedAt: node\.updatedAt\.toISOString\(\)/.test(read) && !/updatedAt: r\.updatedAt\.toISOString\(\)/.test(read), "reads: search hits and reads report the content stamp, not the node row");
check(/lib\/domain\/mcp\/read\.ts/.test(src("scripts/validate-private-content.ts")), "reads: the seam is registered with the private-content gate");
const resources = src("lib/domain/mcp/resources.ts");
check(/renderNoteForMcp\(/.test(resources), "resources: the note resource renders through the seam");

// Tools report real outcomes: a context write names what it did NOT store
// (unknown keys, user-owned sections, signals outside Enhanced mode) in
// both channels, so "changed" never reads as "everything landed".
const context = src("lib/domain/mcp/tools/context.ts");
check(/applyGeneratedSections\(/.test(context), "context: writes go through the engine's applyGeneratedSections");
check(/resolvedMode !== ContextMode\.ENHANCED/.test(context) && /section: "signals"/.test(context), "context: signals sent outside Enhanced mode are reported as dropped");
check(/dropped: result\.dropped/.test(toolBlock("garden_update_ai_context") ?? ""), "context: the tool result carries dropped in structuredContent");

// Column editing (MCP-CHARTERS-AND-SCHEMA-PLAN §B4–§B7): owner only, ONE
// judgement shared with chat, writes through the domain's schema writers,
// apply only against the fingerprint the caller planned on, and the result
// is the schema re-read from the database.
const schemaTool = src("lib/domain/mcp/tools/schema.ts");
check(/canAlterSchema\(opened\.level\)/.test(schemaTool), "columns: owner-only (canAlterSchema) after scope");
check(
  /planColumnAdds\(/.test(schemaTool) && /planDescribes\(/.test(schemaTool) && /planOptionAdds\(/.test(schemaTool) && /planMoves\(/.test(schemaTool),
  "columns: every change is judged by the shared planners (no second validator)"
);
check(/applyLinkedSchema\(/.test(schemaTool) && /updateColumn\(/.test(schemaTool), "columns: writes go through applyLinkedSchema / updateColumn");
check(!/prisma\.dataColumn\.(create|update|updateMany|delete|deleteMany)\(/.test(schemaTool), "columns: the MCP schema module never writes columns through Prisma directly");
check(
  /args\.expectSchema\.trim\(\) !== fingerprint/.test(schemaTool) && /schemaFingerprint\(opened\.table\.columns\)/.test(schemaTool),
  "columns: apply compares expectSchema against the LIVE fingerprint before writing"
);
check(/!args\.expectSchema/.test(schemaTool), "columns: apply without expectSchema is refused");
const applyAt = schemaTool.indexOf("applyLinkedSchema(");
const readBackAt = schemaTool.indexOf("const after = await loadTable(");
check(readBackAt > applyAt && applyAt > 0 && /verify\(after,/.test(schemaTool), "columns: outcomes are checked against the table re-read AFTER the writes");
check(/schemaFingerprint\(table\.columns\)/.test(read) && /schema,/.test(read), "columns: garden_read on a database returns the schema fingerprint");
check(!/garden:write-files/.test(toolBlock("garden_change_columns") ?? ""), "columns: column editing is its own grant, not write-files (D1)");

// Renames and deletes are ISOLATED from ordinary column writing (owner
// directive 2026-12-01): their own tools, their own grant, the user's request
// in every call — and garden_change_columns has no path to either.
check(
  !/\b(rename|renames|remove|delete|columns)\b\s*:/.test(src("lib/domain/mcp/schemas.ts").slice(src("lib/domain/mcp/schemas.ts").indexOf("export const changeColumnsInput"), src("lib/domain/mcp/schemas.ts").indexOf("export const renameColumnsInput"))),
  "isolation: garden_change_columns' input has no rename / remove / delete field"
);
check(!/softDeleteColumn\(|planColumnChanges\(|updateColumn\([^)]*name:/.test(schemaTool), "isolation: garden_change_columns never renames or deletes (no softDeleteColumn, no planColumnChanges, no name in updateColumn)");
const restructure = src("lib/domain/mcp/tools/restructure.ts");
check(/planColumnChanges\(/.test(restructure), "isolation: renames and deletes are judged by chat's planner (planColumnChanges), not a second one");
check(/!args\.userRequest\?\.trim\(\)/.test(restructure), "isolation: a rename or delete without the user's request is refused");
check(/schemaFingerprint\(table\.columns\)/.test(restructure) && /args\.expectSchema\.trim\(\) !== fingerprint/.test(restructure) && /const after = await loadTable\(/.test(restructure), "isolation: renames and deletes apply against the fingerprint and report the re-read table");
check(/annotations: DESTRUCTIVE/.test(toolBlock("garden_delete_columns") ?? ""), "isolation: garden_delete_columns is marked destructive");
for (const name of ["garden_rename_columns", "garden_delete_columns"]) {
  check(/\$\{USER_INITIATED_SCHEMA_RULE\}/.test(toolBlock(name) ?? "") && /ONLY when the user explicitly asked/.test(toolBlock(name) ?? ""), `isolation: ${name}'s description says only on the user's explicit request`);
}
// Protection is the USER's: no AI path may set or clear it.
for (const file of ["lib/domain/mcp/tools/schema.ts", "lib/domain/mcp/tools/restructure.ts", "lib/domain/ai/tools/data-tools.ts"]) {
  check(!/protected\s*[:=]\s*(true|false)|delete [a-zA-Z.]*\.protected/.test(src(file)), `protection: ${file} never sets or clears a column's protected flag`);
}
check(/isProtectedColumn\(/.test(src("lib/domain/data/column-changes.ts")) && /isProtectedColumn\(/.test(src("lib/domain/data/column-edits.ts")), "protection: the shared planners refuse protected columns");

// Charters are impossible to overlook (MCP-CHARTERS-AND-SCHEMA-PLAN §A1):
// recognised where models meet them, marked in BOTH channels, compiled by
// default, raw only on request; resolved once with chat, phrased for MCP.
const charters = src("lib/domain/mcp/charters.ts");
check(
  /CHARTER — "\$\{title\}": the user's operating procedure for a recurring task\. Follow it: standing rules always, phases in order\. Do not summarise it or improvise around it\./.test(charters),
  "charters: the banner wording is pinned"
);
check(/const parts: string\[\] = \[banner,/.test(charters), "charters: the compiled text OPENS with the banner");
check(/banner,\s*\n\s*title: node\.title/.test(charters) && /manifest,/.test(charters) && /preflight: CHARTER_SCHEMA_PREFLIGHT_MCP/.test(charters), "charters: the structured copy carries banner, manifest and preflight");
check(/resolveCharterLinks\(/.test(charters) && /surface: "mcp"/.test(charters) && /reachableDatabaseIds: await scope\.tableIds\(\)/.test(charters), "charters: links resolve through the shared resolver; columns through the ONE describer, phrased for MCP, within reach");
check(/garden_query_rows database/.test(charters) && !/query_database|read_content|read_folder_context/.test(charters), "charters: the MCP manifest names MCP tools only");
check(/structured\.kind = "charter"/.test(read) && /sections\.unshift\(/.test(read) && /charterBanner\(node\.title\)/.test(read), "charters: garden_read puts kind in the structured channel and the banner FIRST in the text, whatever parts were asked");
check(/structured\.charter = compiled\.structured/.test(read) && /structured\.body = capped\.text/.test(read), "charters: the compiled charter is in BOTH channels");
check(/const wantsSource = parts\.has\("source"\)/.test(read) && /!wantsSource && \(parts\.has\("body"\) \|\| parts\.has\("charter"\)\)/.test(read), "charters: compiled by default; the raw note only on parts: [\"source\"]");
check(/if \(charter\) hit\.charter = true/.test(read) && /CHARTER_LABEL/.test(read), "charters: search hits carry the flag and the CHARTER · label");
check(/chartersOnly/.test(read), "charters: search accepts types: [\"charter\"]");
const tree = src("lib/domain/mcp/tree.ts");
check(/charter: true/.test(tree) && /CHARTER · /.test(tree), "charters: tree entries carry the flag and the label");
check(/SERVER_INSTRUCTIONS = `[\s\S]*Items marked CHARTER are the user's operating procedures[\s\S]*follow it[\s\S]*`/.test(server), "charters: the server instructions say to read and follow a CHARTER");
check(/compileCharterForMcp\(/.test(src("lib/domain/mcp/prompts.ts")), "charters: the charter prompt renders through the same compiler");
const preflight = src("lib/domain/ai/charters/schema-preflight.ts");
for (const phrase of [
  "If the user is present, tell them what is missing and, only if they ask, add it with garden_change_columns",
  "If no user is present (a scheduled or unattended run), record what is missing in the run's log and end the sitting",
  "Never invent a substitute or bookkeeping column",
]) {
  check(preflight.includes(phrase), `charters: the MCP preflight says "${phrase.slice(0, 48)}…"`);
}
check(/resolveCharterLinks\(userId, references\)/.test(src("app/api/ai/chat/route.ts")), "charters: chat's manifest resolves through the same resolver as MCP");

// Sittings (§A4): one call, counters ADDED on the server under
// compare-and-set, Qualified derived, tables only with write-files.
const sitting = src("lib/domain/mcp/tools/sitting.ts");
check(/ensureQuest\(/.test(sitting) && /closeSitting\(/.test(sitting), "sittings: recorded through the quest machinery (ensureQuest + closeSitting), not a second implementation");
check(!/prisma\.dataRow\.(create|update|updateMany|delete|deleteMany)\(/.test(sitting), "sittings: no direct row writes");
check(/hasCapability\(principal, "garden:write-files"\)/.test(sitting) && /listQuestLabels\(/.test(sitting), "sittings: creating a master or a quest needs write-files; the refusal lists the quests to continue");
const quests = src("lib/domain/ai/quests.ts");
const close = quests.slice(quests.indexOf("export async function closeSitting"));
check(/hasExpectation: true/.test(close) && /status === "stale"/.test(close), "sittings: counters are added under compare-and-set and retried on a stale read");
check(/derivedQualified/.test(close), "sittings: Qualified is derived from the quest ledger, never model-asserted");
check(
  /export async function ensureQuest\(input: EnsureQuestInput\)[\s\S]{0,400}pg_advisory_xact_lock\([\s\S]{0,200}return ensureQuestUnlocked\(input\)/.test(quests),
  "sittings: continue-or-create runs under an advisory lock per (master, label) — two runs starting one new quest make ONE quest"
);
const ensure = quests.slice(quests.indexOf("export async function ensureQuest"), quests.indexOf("export async function recordQuestItem"));
check(/columnKey: masterCols\["Sittings"\],\s*value: sittings \+ 1,\s*expect: sittingsCell/.test(ensure), "sittings: the Sittings stamp is compare-and-set, retried on a stale read");
// The CAS is only real if the rows are locked before they are read: writeCells
// writes the whole row document back, and checks expect against what it read.
const mutations = src("lib/domain/data/server/mutations.ts");
const wc = mutations.slice(mutations.indexOf("export async function writeCells"));
const lockAt = wc.indexOf("FOR UPDATE");
const readAt = wc.indexOf("tx.dataRow.findMany(");
check(lockAt > 0 && readAt > lockAt && /ORDER BY id FOR UPDATE/.test(wc), "writes: writeCells locks its rows (in id order) BEFORE reading them — without it, compare-and-set loses concurrent updates");
const jurisdiction = src("lib/domain/mcp/jurisdiction.ts");
check(/charterLedgerIds\(\)/.test(jurisdiction) && /reach, \.\.\.\(await this\.charterLedgerIds\(\)\)/.test(jurisdiction), "sittings: a charter in reach brings its own ledgers (D3), added AFTER the relation walk");

// ── D. auth ───────────────────────────────────────────────────────────

const route = src("app/api/mcp/route.ts");
// Other options (resourceMetadataPath — pinned by mcp:oauth:check) may ride along; required: true may not leave.
check(/withMcpAuth\(\s*handler,\s*verifyMcpBearer,\s*\{[^}]*\brequired:\s*true\b[^}]*\}\s*\)/.test(route), "auth: the route requires a bearer token through verifyMcpBearer");
const auth = src("lib/domain/mcp/auth.ts");
check(/validateMcpToken\(bearerToken, "garden:read"\)/.test(auth), "auth: the verifier uses the one token validator");
// Domain services open logger spans; a span outside a trace throws, so every
// tool call must run inside withRouteTrace (2026-12-06: garden_demo_delete →
// trashContent failed with an internal error until the route was wrapped).
check(/withRouteTrace\(req, \{ route: "\/api\/mcp" \}, \(\) => authed\(req\)\)/.test(route) && /export \{ traced as GET, traced as POST, traced as DELETE \}/.test(route), "trace: every MCP request runs inside withRouteTrace");

if (failures > 0) {
  console.error(`\nmcp:surface:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log(`mcp:surface:check — OK (${TOOL_SCHEMAS.length} schemas, ${READ_TOOLS.length} read tools, ${Object.keys(WRITE_TOOLS).length} write tools, 6 resources, 2 prompts)`);
