/**
 * organizing:check — the AI's hygiene reads (`find_clutter` in the chat,
 * `garden_find_clutter` over MCP) find clutter in the user's folders and NOTHING
 * ELSE (owner brief, 2026-12-19; plan: ORGANIZING-TOOLS-PLAN.md).
 *
 * What it pins, because tsc cannot see it:
 *   1. LEVERS, NEVER SILENT CAPS. Every lever clamps with a note; an unknown kind
 *      is a teaching refusal; every partial page says "showing a–b of N" and how to
 *      read on; the default page is short.
 *   2. THE RULES. A tab is stale only when BOTH its membership and its item are
 *      older than the threshold; duplicates are the same visible text or the same
 *      title in ONE folder (never the same title across folders); a title group
 *      already explained by a text group is not repeated; blank text never groups.
 *   3. HONEST WORDS. "Stale" is "not edited" (the garden keeps no view history); a
 *      report never claims anything was moved, tagged, sorted or deleted.
 *   4. IT ONLY READS. No write in any file of the feature, no note body selected,
 *      duplicate detection compares an md5 of the private-stripped column.
 *   5. THE SEAMS. Workspace tabs are read only by `loadAiStaleTabs` (which goes
 *      through the one visibility filter); the MCP tool applies the token's reach
 *      to folders AND workspaces; both surfaces call the same `runHygiene`.
 *   6. WIRING. One family, one settings section, a menu line, the factory
 *      registered in the route and the drift gate; the MCP tool is registered
 *      read-only with no capability check.
 *
 * Run: pnpm organizing:check  (ORGANIZING_ROOT=<copy> to mutation-test the SOURCE
 * checks; the rule checks load the real module, so mutate it in place and restore
 * it from git).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_DAYS,
  DEFAULT_LIMIT,
  HYGIENE_KINDS,
  MAX_DAYS,
  MAX_LIMIT,
  MIN_DUPLICATE_TEXT_CHARS,
  READ_ONLY_REMINDER,
  ageInDays,
  cutoffFor,
  daysFor,
  describeDuplicates,
  describeEmptyFolders,
  describeOrphans,
  describeOverview,
  describeStaleTabs,
  footerFor,
  groupDuplicates,
  idleDays,
  isStaleTab,
  normalizeTitle,
  pageOf,
  rankByNeglect,
  rankStaleTabs,
  resolveLevers,
  type DuplicateCandidate,
  type StaleTabRow,
} from "@/lib/domain/organizing/hygiene-pure";
import { ALL_TOOL_IDS, TOOL_GROUPS } from "@/lib/domain/ai/tools/metadata";
import { ORGANIZING_TOOL_IDS } from "@/lib/domain/ai/tools/organizing-metadata";
import { DEFAULT_MCP_CAPABILITIES, MCP_CAPABILITIES } from "@/lib/domain/mcp/capabilities";
import { batchProblem, describeTrashTarget, MAX_ORGANIZE_ITEMS, trashLines, trashSummary, undoMoves, type PreviousPlace, type TrashTarget } from "@/lib/domain/organizing/organize-pure";
import { placeAmongSiblings } from "@/lib/domain/content/sibling-order";

const ROOT = process.env.ORGANIZING_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const code = (rel: string) => strip(read(rel));

let failures = 0;
let total = 0;
function check(ok: boolean, name: string, detail?: string) {
  total++;
  if (ok) return console.log(`ok   ${name}`);
  failures++;
  console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}

const NOW = new Date("2026-12-19T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const levers = (raw: Record<string, unknown> = {}) => resolveLevers(raw);

// ── 1. Levers, never silent caps ──────────────────────────────────────────────
check(levers().kind === "overview" && levers({}).refusal === undefined, "no kind means the overview, never a refusal");
check(levers({ kind: "Stale Tabs" }).kind === "stale_tabs" && levers({ kind: "stale-tabs" }).kind === "stale_tabs", "a kind resolves by meaning (case, spaces, hyphens)");
check(levers({ kind: "dupes" }).kind === "duplicates" && levers({ kind: "empty" }).kind === "empty_folders" && levers({ kind: "orphan" }).kind === "orphans", "the names a model has reasonably guessed resolve");
const bad = levers({ kind: "everything" });
check(!!bad.refusal && HYGIENE_KINDS.every((k) => bad.refusal!.includes(k)) && bad.refusal!.includes("everything"), "an unknown kind teaches: what was received and every accepted kind, in one reply");
check(DEFAULT_LIMIT <= 20 && MAX_LIMIT >= 100, "the default page is short (it is the user's money) and one call can still read a long list");
const big = levers({ limit: 5000 });
check(big.limit === MAX_LIMIT && big.notes.some((n) => /offset/.test(n) && n.includes(String(MAX_LIMIT))), "a limit past the ceiling clamps WITH a note that points at offset");
check(levers({ limit: 0 }).limit === DEFAULT_LIMIT && levers({ limit: 0 }).notes.length === 1, "a limit below 1 keeps the default and says so");
check(levers({ days: 0 }).days === 1 && levers({ days: 0 }).notes.length === 1, "days below 1 clamps to 1 and says so");
check(levers({ days: 99999 }).days === MAX_DAYS && levers({ days: 99999 }).notes.length === 1, "days past the ceiling clamps and says so");
check(levers({ days: "30" }).days === 30 && levers({ limit: "5" }).limit === 5 && levers({ offset: "10" }).offset === 10, "numbers sent as strings are read, not rejected");
check(levers({ offset: -3 }).offset === 0 && levers({ offset: -3 }).notes.length === 1, "a negative offset starts at 0 and says so");
check(levers({ days: 10.9 }).days === 10, "a fractional day count is floored");
check(levers({ days: 5, limit: 5 }).notes.length === 0, "a sane request produces no notes");
check(DEFAULT_DAYS.stale_tabs === 14 && DEFAULT_DAYS.orphans === 7 && DEFAULT_DAYS.empty_folders === 7, "defaults: tabs 14 days; a new note or folder gets a week before it counts");
check(daysFor("orphans", { days: null }) === 7 && daysFor("orphans", { days: 30 }) === 30, "an explicit days beats the kind's default");
check(cutoffFor(NOW, 14).getTime() === daysAgo(14).getTime() && ageInDays(daysAgo(3), NOW) === 3 && ageInDays(new Date(NOW.getTime() + 5000), NOW) === 0, "cutoff and age count whole days and never go negative");

// ── 2. The staleness rule ─────────────────────────────────────────────────────
const cutoff = cutoffFor(NOW, 14);
check(isStaleTab({ addedAt: daysAgo(30), updatedAt: daysAgo(20) }, cutoff), "in the workspace 30 days, last edited 20 days ago: stale");
check(!isStaleTab({ addedAt: daysAgo(30), updatedAt: daysAgo(2) }, cutoff), "a tab that has been open for weeks on an item edited two days ago is NOT stale");
check(!isStaleTab({ addedAt: daysAgo(2), updatedAt: daysAgo(40) }, cutoff), "an old item the user opened two days ago is NOT stale");
check(idleDays({ addedAt: daysAgo(30), updatedAt: daysAgo(20) }, NOW) === 20 && idleDays({ addedAt: daysAgo(15), updatedAt: daysAgo(90) }, NOW) === 15, "idle time runs from the LATER of joining and editing");
const tab = (id: string, title: string, added: number, edited: number, extra: Partial<StaleTabRow> = {}): StaleTabRow => ({
  id, title, type: "note", parent: "Projects", workspaceId: "w1", workspaceName: "Career", addedAt: daysAgo(added), updatedAt: daysAgo(edited), ...extra,
});
const ranked = rankStaleTabs([tab("a", "Recent", 20, 20), tab("b", "Oldest", 90, 80), tab("c", "Middle", 40, 30), tab("d", "Alpha tie", 20, 20)], NOW);
check(ranked.map((r) => r.id).join() === "b,c,d,a", "longest idle first; ties by title so pages are stable");
const neglected = rankByNeglect([
  { id: "1", title: "New", updatedAt: daysAgo(10) },
  { id: "2", title: "Old", updatedAt: daysAgo(100) },
]);
check(neglected[0].id === "2", "orphans and empty folders rank longest-untouched first");

// ── 3. Duplicates ─────────────────────────────────────────────────────────────
const cand = (id: string, title: string, fp: string | null, parentId: string | null, extra: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
  id, title, type: "note", parent: parentId ? `Folder ${parentId}` : null, parentId, updatedAt: daysAgo(Number(id.replace(/\D/g, "")) || 1), textFingerprint: fp, ...extra,
});
const textTwins = groupDuplicates([cand("n1", "Trip plan", "H1", "A"), cand("n2", "Totally different title", "H1", "B"), cand("n3", "Solo", "H2", "A")]);
check(textTwins.length === 1 && textTwins[0].reason === "same-text" && textTwins[0].items.length === 2, "the same visible text is a duplicate wherever it lives");
const titleTwins = groupDuplicates([cand("n1", "Meeting notes", null, "A"), cand("n2", "meeting  notes", null, "A"), cand("n3", "Meeting notes", null, "B")]);
check(titleTwins.length === 1 && titleTwins[0].reason === "same-title" && titleTwins[0].items.map((i) => i.id).sort().join() === "n1,n2", "the same title in ONE folder is a duplicate; the same title in a different folder is not");
check(groupDuplicates([cand("n1", "Meeting notes", null, "A"), cand("n2", "Meeting notes", null, "B")]).length === 0, "two folders can each have a 'Meeting notes' without being flagged");
check(normalizeTitle("Plan") === normalizeTitle("Plan (2)") && normalizeTitle("Plan") === normalizeTitle("Plan copy") && normalizeTitle("Plan") === normalizeTitle("Copy of Plan") && normalizeTitle("PLAN  ") === "plan", "copy marks and spacing are ignored when comparing titles");
check(normalizeTitle("Plan B") !== normalizeTitle("Plan"), "a different title is a different title");
const both = groupDuplicates([cand("n1", "Plan", "H1", "A"), cand("n2", "Plan (2)", "H1", "A")]);
check(both.length === 1 && both[0].reason === "same-text", "a title group already explained by a text group is not repeated");
check(groupDuplicates([cand("n1", "x1", null, "A"), cand("n2", "x2", null, "B")]).length === 0 && groupDuplicates([cand("n1", "A", null, "A"), cand("n2", "B", null, "A")]).length === 0, "notes with no fingerprint and different titles never group");
check(groupDuplicates([cand("n1", "Untitled", null, "A"), cand("n2", "Untitled", null, "A")]).length === 0, "two untitled notes are not 'the same note'");
check(MIN_DUPLICATE_TEXT_CHARS >= 20, "a text must be substantial to count as a duplicate (two blank notes are not one note twice)");
const order = groupDuplicates([
  cand("n1", "P", "H1", "A"), cand("n2", "Q", "H1", "B"),
  cand("n3", "R", "H2", "A"), cand("n4", "S", "H2", "B"), cand("n5", "T", "H2", "C"),
]);
check(order[0].items.length === 3 && order[1].items.length === 2, "the biggest group comes first");
check(order[0].items[0].updatedAt.getTime() >= order[0].items[1].updatedAt.getTime(), "within a group, the most recently touched is first");

// ── 4. Paging and the footer ──────────────────────────────────────────────────
const seq = Array.from({ length: 40 }, (_, i) => i);
const p1 = pageOf(seq, 15, 0);
check(p1.items.length === 15 && p1.total === 40 && p1.from === 1 && p1.to === 15 && p1.nextOffset === 15, "page one: items, the TOTAL, the range and where the next page starts");
const p3 = pageOf(seq, 15, 30);
check(p3.items.length === 10 && p3.from === 31 && p3.to === 40 && p3.nextOffset === null, "the last page has no next offset");
check(pageOf(seq, 15, 500).items.length === 0 && pageOf(seq, 15, 500).from === 0, "an offset past the end shows nothing and says so honestly");
const foot = footerFor(p1, levers()).join(" ");
check(/Showing 1–15 of 40/.test(foot) && /offset 15/.test(foot) && /days or folder/.test(foot), "a partial page says what it shows, of how many, and the levers that change it");
check(/the last of 40/.test(footerFor(p3, levers()).join(" ")), "the final page says it is the last");
check(/That is all 3/.test(footerFor(pageOf([1, 2, 3], 15, 0), levers()).join(" ")), "a complete list says so");
for (const n of [16, 50, 101]) {
  const rows = Array.from({ length: n }, (_, i) => tab(`t${i}`, `Item ${i}`, 60 + i, 60 + i));
  const text = describeStaleTabs(rows, pageOf(rankStaleTabs(rows, NOW), 15, 0), levers(), NOW);
  check(text.includes(`of ${n}`) && /offset 15/.test(text), `${n} stale tabs: the report states the total and how to read on (nothing is silently cut)`);
}
const noStale = describeStaleTabs([], pageOf([], 15, 0), levers(), NOW);
check(noStale.includes("None") && /no view history/.test(noStale) && /not edited/.test(noStale), "an empty result says None, and still says 'not edited' rather than implying nothing was unread");

// ── 5. Honest words ───────────────────────────────────────────────────────────
const staleText = describeStaleTabs([tab("a", "Draft", 30, 30)], pageOf([tab("a", "Draft", 30, 30)], 15, 0), levers(), NOW);
check(/not edited/.test(staleText) && /no view history/.test(staleText) && !/unread|haven't (read|opened)|never (read|opened)/i.test(staleText), "'stale' means not edited, and the report says there is no view history");
check(staleText.includes('"Career"') && staleText.includes("idle 30d") && staleText.includes("id: a"), "a stale tab names its workspace, its idle time and its id");
const overviewText = describeOverview(
  { staleTabs: 3, orphans: 0, duplicateGroups: 2, emptyFolders: 1, staleDays: 14, orphanDays: 7, emptyDays: 7 },
  { staleTabs: ["A", "B"], orphans: [], duplicates: ["Plan"], emptyFolders: ["Old"] }
);
check(overviewText.includes(READ_ONLY_REMINDER) && /nothing was moved, tagged, sorted or deleted/.test(READ_ONLY_REMINDER) && /OFFER/.test(READ_ONLY_REMINDER), "the overview ends by saying it only looked and telling the model to offer, not claim");
check(/Orphan notes: 0 \(none\)/.test(overviewText) && /kind "stale_tabs"/.test(overviewText) && /kind "duplicates"/.test(overviewText), "the overview shows each count and the call that opens it; an empty kind is just 'none'");
const dupText = describeDuplicates(pageOf(textTwins, 15, 0), levers());
check(/private parts are not compared/.test(dupText) && /read both before suggesting/.test(describeDuplicates(pageOf(textTwins, 15, 0), levers())), "'same text' says private parts are not compared, and to read both before suggesting one go");
const orphanText = describeOrphans(pageOf([{ id: "o1", title: "Loose", type: "note", parent: null, createdAt: daysAgo(40), updatedAt: daysAgo(30) }], 15, 0), levers(), NOW);
check(/a folder the user already has/.test(orphanText), "an orphan report points at the user's existing folders, never at inventing one");
const emptyText = describeEmptyFolders(pageOf([{ id: "f1", title: "Old stuff", type: "folder", parent: null, createdAt: daysAgo(90), updatedAt: daysAgo(90) }], 15, 0), levers(), NOW);
check(/ask before suggesting it go/.test(emptyText), "an empty folder may be waiting on purpose: the report says to ask");
const claims = /\b(I|have|has|was|were|been)\s+(moved|tagged|sorted|deleted|filed|fixed)\b/i;
check(![staleText, orphanText, emptyText, dupText].some((t) => claims.test(t)), "no report claims anything changed");
const poisoned = { ...tab("p", "Safe title", 30, 30), body: "PRIVATE-BODY-SENTINEL", searchText: "PRIVATE-BODY-SENTINEL" } as StaleTabRow;
const leaked = [
  describeStaleTabs([poisoned], pageOf([poisoned], 15, 0), levers(), NOW),
  describeDuplicates(pageOf(groupDuplicates([{ ...cand("n1", "A1", "H", "A"), body: "PRIVATE-BODY-SENTINEL" } as DuplicateCandidate, cand("n2", "B1", "H", "B")]), 15, 0), levers()),
].join("\n");
check(!leaked.includes("PRIVATE-BODY-SENTINEL") && leaked.includes("Safe title"), "a report carries titles, ids and ages — a body field handed to it is never printed");

// ── 6. It only reads ──────────────────────────────────────────────────────────
const WRITE_CALL = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\$executeRaw|\$transaction|\b(INSERT\s+INTO|UPDATE\s+"|DELETE\s+FROM)\b/i;
const FEATURE_FILES = [
  "lib/domain/organizing/hygiene-pure.ts",
  "lib/domain/organizing/hygiene-queries.ts",
  "lib/domain/organizing/hygiene-service.ts",
  "lib/domain/ai/tools/organizing-tools.ts",
  "lib/domain/ai/tools/organizing-metadata.ts",
  "lib/domain/mcp/tools/clutter.ts",
];
for (const file of FEATURE_FILES) check(!WRITE_CALL.test(code(file)), `${file} contains no write`, WRITE_CALL.exec(code(file))?.[0]);
const visibility = code("extensions/workplaces/server/ai-visibility.ts");
const loader = /export async function loadAiStaleTabs[\s\S]*?\n\}\n/.exec(visibility)?.[0] ?? "";
check(loader.length > 400 && !WRITE_CALL.test(loader), "loadAiStaleTabs reads and does not write");
const queries = code("lib/domain/organizing/hygiene-queries.ts");
const orphanFn = /export async function findOrphanNotes[\s\S]*?\n\}\n/.exec(queries)?.[0] ?? "";
check(!/tiptapJson|notePayload:|metadata:\s*true/.test(queries) && !/select:\s*\{[^}]*searchText/.test(queries), "no query selects a note's body, its JSON or its metadata");
check(/metadata -> 'periodicNote' IS NOT NULL/.test(orphanFn) && /\.filter\(\(r\) => !periodic\.has\(r\.id\)\)/.test(orphanFn), "the daily/weekly notes the garden generates for itself are never called orphans (a key test in the database, no metadata read)");
check(/md5\(np\."searchText"\)/.test(queries) && /length\(btrim\(np\."searchText"\)\) >= \$\{MIN_DUPLICATE_TEXT_CHARS\}/.test(queries), "duplicate detection fingerprints the private-stripped column in the database and returns only the hash");
const fn = (name: string) => new RegExp(`export async function ${name}[\\s\\S]*?\\n\\}\\n`).exec(queries)?.[0] ?? "";
for (const name of ["findOrphanNotes", "findEmptyFolders", "resolveFolderScope"]) {
  check(fn(name).length > 200 && /where: \{\s*ownerId: userId,/.test(fn(name)), `${name} is scoped to the user's own content (its first filter is the owner)`);
}
check((fn("resolveFolderScope").match(/ownerId: userId/g) ?? []).length >= 2 && /"ownerId" = \$\{userId\}::uuid/.test(fn("resolveFolderScope")), "…including the folder lookup by name and the subtree walk");
check(/n\."ownerId" = \$\{userId\}::uuid/.test(fn("findDuplicateCandidates")), "the duplicate scan is scoped to the user's own content");
check((queries.match(/deletedAt: null/g) ?? []).length >= 6 && /n\."deletedAt" IS NULL/.test(queries), "the trash is never reported");
const orphanQuery = orphanFn;
for (const [clause, why] of [
  [/contentType: "note"/, "notes only"], [/role: "primary"/, "primary nodes only"], [/parentId: null/, "no folder home"], [/ownedByNoteId: null/, "not an embed owned by a note"],
  [/createdAt: \{ lt: cutoff \}/, "old enough to be clutter"], [/promotedFromRow: null/, "not a database row's page"], [/children: \{ none: \{ deletedAt: null \} \}/, "holding nothing"],
  [/contentTags: \{ none: \{\} \}/, "no tags"], [/targetLinks: \{ none: \{ source: \{ ownerId: userId, deletedAt: null \} \} \}/, "no live note links to it"],
  [/shortcutsToThis: \{ none: \{ content: \{ deletedAt: null \} \} \}/, "no live shortcut points at it"],
] as Array<[RegExp, string]>) check(clause.test(orphanQuery), `an orphan is: ${why}`);
const emptyQuery = /export async function findEmptyFolders[\s\S]*?\n\}\n/.exec(queries)?.[0] ?? "";
check(/contentType: "folder"/.test(emptyQuery) && /children: \{ none: \{ deletedAt: null \} \}/.test(emptyQuery) && /createdAt: \{ lt: cutoff \}/.test(emptyQuery) && /shortcutsToThis/.test(emptyQuery), "an empty folder is: a folder, nothing in it, old enough, and not a shortcut's target");

// ── 7. The seams ──────────────────────────────────────────────────────────────
check(/loadAiWorkspaces\(userId\)/.test(loader) && /workspaceId: \{ in: ids \}/.test(loader), "stale tabs are read only for the workspaces the user lets an AI see (hidden ones and their benches are never in `ids`)");
check(/addedAt: \{ lt: opts\.cutoff \}/.test(loader) && /updatedAt: \{ lt: opts\.cutoff \}/.test(loader) && /deletedAt: null/.test(loader) && /ownerId: userId/.test(loader), "…and only tabs whose membership AND item are old, on live content the user owns");
check(/allowedWorkspaceIds/.test(loader) && /chooseWorkspace\(visible, opts\.workspace\)/.test(loader) && /workspaceUnavailable = true/.test(loader), "a named workspace resolves through the same chooser, and one that cannot be used is ONE answer (all visible are read)");
const service = code("lib/domain/organizing/hygiene-service.ts");
check(/loadAiStaleTabs\(userId,/.test(service) && !/contentWorkspace/.test(service), "the service gets tabs from the loader, never from the workspace tables");
check(/isStaleTab\(r, cutoff\)/.test(service) && /inScope\(scope, r\.contentId\)/.test(service), "tab rows are re-judged by the pure rule and filtered to the caller's reach");
check(/orphans\(userId, levers, reach\.allowedIds, now\)/.test(service) && /findOrphanNotes\(userId, cutoffFor\(now, daysFor\("orphans", levers\)\), reach\.allowedIds\)/.test(service), "orphans are filtered by the token's reach (they have no folder to narrow by)");
check(/resolveFolderScope\(userId, levers\.folder, reach\.allowedIds\)/.test(service) && /folder\.refusal/.test(service), "the folder lever is intersected with the token's reach, and a folder it cannot use is refused");
check(/inScope\(reach, id\)/.test(queries) && /One answer for "no such folder"/.test(read("lib/domain/organizing/hygiene-queries.ts")), "a folder outside reach and a folder that does not exist get the same answer");
const mcp = code("lib/domain/mcp/tools/clutter.ts");
check(/scope\.subtreeIds\(\)/.test(mcp) && /loadReachableAiWorkspaces\(scope\)/.test(mcp) && /runHygiene\(scope\.userId, args,/.test(mcp), "MCP: the token's folders and workspaces are applied, then the shared engine runs");
check(/runHygiene\(ctx\.userId, args, WHOLE_GARDEN\)/.test(code("lib/domain/ai/tools/organizing-tools.ts")), "in-app: the same engine, over the whole garden the user already owns");
const rawWorkspaceReads = FEATURE_FILES.filter((f) => /\bcontentWorkspace[A-Za-z]*\b/.test(code(f)));
check(rawWorkspaceReads.length === 0, "no file of the feature touches a workspace table directly", rawWorkspaceReads.join(", "));

// ── 8. Wiring ─────────────────────────────────────────────────────────────────
check(ORGANIZING_TOOL_IDS.length === 1 && ORGANIZING_TOOL_IDS[0] === "find_clutter", "the family holds find_clutter");
check(ALL_TOOL_IDS.filter((id) => id === "find_clutter").length === 1, "find_clutter is user-configurable exactly once");
check(TOOL_GROUPS.some((g) => g.label === "Organizing" && g.ids.includes("find_clutter")), "Settings → AI shows an Organizing section holding it");
const menu = code("lib/domain/ai/tools/menu.ts");
check(/find_clutter: \{ family: "organizing"/.test(menu) && /"workspaces",\s*"organizing"/.test(menu) && /organizing: "/.test(menu), "the menu has a line for it, a label, and a place in the order");
check(/\.\.\.createOrganizingTools\(\{ userId: session\.user\.id \}\)/.test(code("app/api/ai/chat/route.ts")), "the chat route attaches the family");
check(/Organizing: "lib\/domain\/ai\/tools\/organizing-tools\.ts"/.test(code("scripts/validate-ai-drift.ts")) && /^\s+find_clutter: tool\(\{/m.test(code("lib/domain/ai/tools/organizing-tools.ts")), "the drift gate knows the factory, and the tool is written as `name: tool({`");
const toolSrc = code("lib/domain/ai/tools/organizing-tools.ts");
check(!/needsApproval/.test(toolSrc), "a read needs no approval (the writes that come later will)");
check(!/\.(min|max|int|enum|regex|refine)\(/.test(/inputSchema: z\.object\(\{[\s\S]*?\}\),\s*execute/.exec(toolSrc)?.[0] ?? "x.min(") && /inputSchema: z\.object\(\{[\s\S]*?\}\),\s*execute/.test(toolSrc), "the schema describes shape only; execute judges (AI-ARCHITECTURE §5)");
check(/This only looks/.test(toolSrc) && /ALREADY have/.test(toolSrc) && /never invent/.test(toolSrc), "the model is told it only looks and to offer homes the user already has");
const server = code("lib/domain/mcp/server.ts");
const reg = /"garden_find_clutter",[\s\S]*?withSession\([^\n]*\n/.exec(server)?.[0] ?? "";
check(reg.length > 200 && /annotations: READ/.test(reg) && !/requireCapability\(/.test(reg), "MCP: garden_find_clutter is registered read-only and needs no write grant");
check(/findClutterInput/.test(reg) && /findClutterForAi\(s\.scope, args\)/.test(reg), "MCP: it calls the reach-applying wrapper");
check(/garden_find_clutter looks for what has drifted/.test(server) && /It only reads\./.test(server) && /say only what a result says was done/.test(server), "the instructions teach the tool, say it only reads, and forbid claiming a change no result reported");
check(/"garden_find_clutter"/.test(code("scripts/validate-mcp-surface.ts")), "mcp:surface:check lists it among the read tools");
check(DEFAULT_MCP_CAPABILITIES.length === 1 && DEFAULT_MCP_CAPABILITIES[0] === "garden:read", "a token still gets only the read grant by default — hygiene needs nothing more");

// ── 9. The writes (move, rename, trash, restore) ──────────────────────────────
check(!!batchProblem([]) && !!batchProblem(["a", "a"]) && batchProblem(["a", "b"]) === null, "a batch must name items, each once");
check(/26 given/.test(batchProblem(Array.from({ length: MAX_ORGANIZE_ITEMS + 1 }, (_, i) => `i${i}`)) ?? "") && batchProblem(Array.from({ length: MAX_ORGANIZE_ITEMS }, (_, i) => `i${i}`)) === null, "a batch past the limit is refused by count, never cut");

// Undo, replayed with the tree's own placement: every subset of a folder, moved out
// (or shuffled to the front), comes back in exactly the original order.
const folderRows = ["a", "b", "c", "d", "e"];
const place = (list: string[], id: string, after: string) =>
  placeAmongSiblings(list.map((x) => ({ id: x })), { id }, { afterId: after === "first" ? null : after, index: 999 }).map((x) => x.id);
let undoOk = true;
for (let mask = 1; mask < 32; mask++) {
  const picked = folderRows.filter((_, i) => mask & (1 << i));
  const before: PreviousPlace[] = picked.map((id) => { const position = folderRows.indexOf(id); return { id, parentId: "F", position, afterId: position > 0 ? folderRows[position - 1] : null }; }).reverse();
  for (const start of [folderRows.filter((x) => !picked.includes(x)), [...picked].reverse().concat(folderRows.filter((x) => !picked.includes(x)))]) {
    let list = start;
    for (const call of undoMoves(before)) {
      let after = call.after;
      for (const id of call.items) { list = place(list, id, after); after = id; }
    }
    if (list.join() !== folderRows.join()) undoOk = false;
  }
}
check(undoOk, "undo puts every possible batch back in its exact original order");
const twoHomes = undoMoves([{ id: "x", parentId: "F", position: 0, afterId: null }, { id: "y", parentId: null, position: 3, afterId: "z" }]);
check(twoHomes.length === 2 && twoHomes[0].to === "F" && twoHomes[0].after === "first" && twoHomes[1].to === "root" && twoHomes[1].after === "z", "items from two places go back to two places; the top level is named, not null");
check(undoMoves([0, 1, 2].map((i) => ({ id: folderRows[i], parentId: "F", position: i, afterId: i ? folderRows[i - 1] : null }))).length === 1, "neighbours that moved together undo in one call");

const target = (o: Partial<TrashTarget> = {}): TrashTarget => ({ id: "t", title: "Old", type: "folder", holds: 0, attached: 0, published: 0, ...o });
const loaded = describeTrashTarget(target({ title: "T".repeat(300), holds: 40, attached: 2, published: 1 }));
check(["holds 40 items", "2 attached items", "1 published page"].every((f) => loaded.slice(0, 90).includes(f)), "what goes with an item is stated before its title, so a long title can't hide it");
check(trashLines(Array.from({ length: 12 }, () => target()), 10).length === 10 && /and 3 more/.test(trashLines(Array.from({ length: 12 }, () => target()), 10)[9]), "the approval lists what fits and counts the rest");
check(trashSummary([target({ holds: 3, attached: 1 })]) === "Move 1 item to the trash, with the 4 items inside or attached", "the summary counts everything that would go");

const writes = code("lib/domain/organizing/organize-service.ts");
const organizeTools = code("lib/domain/mcp/tools/organize.ts");
for (const [name, src] of [["organize-service.ts", writes], ["tools/organize.ts", organizeTools]] as const) {
  check(!/prisma\.\w+\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\$executeRaw/.test(src), `${name} writes no row itself: every change goes through the content services`);
  check(!/purge|hardDelete/i.test(src), `${name} has no path to permanent deletion`);
  check(!/tiptapJson|notePayload|searchText/.test(src), `${name} reads no note body`);
}
const body = (name: string) => new RegExp(`export async function ${name}\\([\\s\\S]*?\\n\\}\\n`).exec(writes)?.[0] ?? "";
check(/reach\.allowedIds\.has\(id\)/.test(writes) && /ownerId: userId, deletedAt: null/.test(writes), "items load only when owned, live and in reach");
check((body("moveItems").match(/loadItems\(/g) ?? []).length === 2, "a move checks reach for the items AND the destination");
check(/if \(reach\.allowedIds\) return refusal\("This token reaches only some folders/.test(body("moveItems")), "a folder-scoped token can't move anything to the top level");
check(/await findEnclosingDemo\(dest\)/.test(body("moveItems")), "nothing is moved into a Live Demo, where it could be published");
for (const name of ["renameItems", "planTrash", "restoreItems"]) check(/findEnclosingDemo\(/.test(body(name)), `${name} leaves Live Demos to their own tools`);
check(/reach\.rootIds\.includes\(item\.id\)/.test(body("moveItems")) && /reach\.rootIds\.some\(/.test(body("planTrash")), "a token can't move or trash its own root");
for (const [name, service] of [["moveItems", "moveContent("], ["renameItems", "renameContent("], ["restoreItems", "restoreTrashItem("]] as const) {
  const b = body(name);
  check(b.indexOf("if (refused.length > 0)") > 0 && b.indexOf("if (refused.length > 0)") < b.indexOf(service), `${name}: one refused item stops the batch before the first write`);
}
check(body("moveItems").indexOf('args.mode === "plan"') < body("moveItems").indexOf("moveContent("), "a plan returns before anything moves");
check(/row\.parent\?\.deletedAt/.test(body("restoreItems")), "an item is never restored into a folder that is still in the trash");
check(!DEFAULT_MCP_CAPABILITIES.includes("garden:organize") && !DEFAULT_MCP_CAPABILITIES.includes("garden:trash") && MCP_CAPABILITIES.includes("garden:organize") && MCP_CAPABILITIES.includes("garden:trash"), "organizing and the trash are two grants, and neither is given by default");
check((organizeTools.match(/if \(!args\.userRequest\.trim\(\)\) return refuse\(NO_REQUEST\)/g) ?? []).length === 3, "move, rename and trash refuse without the user's request");

// ── The exit block comes AFTER every check (a gate that exits first passes vacuously) ──
if (total < 90) {
  console.error(`\norganizing:check — only ${total} checks ran; expected at least 90 (a gate that checks nothing is not green)`);
  process.exit(1);
}
if (failures > 0) {
  console.error(`\norganizing:check — ${failures} failure(s) of ${total}`);
  process.exit(1);
}
console.log(`\norganizing:check — ${total} checks: hygiene reads find clutter, report the whole count, and change nothing`);
