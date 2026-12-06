/**
 * Finder sync gate (FILE-PROVIDER-SYNC-API.md D1, D3, D9; layout B).
 *
 * The sync cursor is kept by Postgres triggers and the "anything changed?" counter by a
 * Prisma client extension, so ordinary new write sites need nothing. This gate pins the
 * ways AROUND those two mechanisms, plus the pure feed rules:
 *
 *   1. Every model related to ContentNode (or to a synced payload) is classified in
 *      lib/domain/sync/synced-models.ts — synced, or not synced with a reason.
 *   2. Every synced table has its triggers in prisma/migrations/**, keyed on the right
 *      column; ContentNode keeps its parent bumps (gap 9) and ignored-column list.
 *   3. Raw SQL writing a synced table is allowlisted (the counter can't see it).
 *   4. `new PrismaClient` exists only where it may (a second client bypasses the counter).
 *   5. The Hocuspocus deploy passes REDIS_URL (collab saves bump the counter there).
 *   6. The shared client is wrapped by the counter extension; every sync route authenticates.
 *   7. Pure rules: cursors, the query-Postgres decision, `:contents` ids, Finder names.
 *
 * Run: pnpm sync:check
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import {
  NOT_SYNCED,
  SYNCED_MODELS,
  SYNC_IGNORED_CONTENT_NODE_COLUMNS,
  SYNC_RAW_WRITE_ALLOWLIST,
  isSyncRelevantWrite,
} from "../lib/domain/sync/synced-models";
import {
  CURSOR_MAX_AGE_MS,
  FEED_TIME_BUDGET_MS,
  HOT_WINDOW_MS,
  contentsFolderName,
  contentsId,
  decideFeed,
  decodeCursor,
  encodeCursor,
  finderName,
  finderPlacement,
  isCursorExpired,
  mayAnswerUnchanged,
  isVisibleInFinder,
  noteIdOfContents,
  shouldEndPage,
  storableParentId,
  titleForRename,
} from "../lib/domain/sync/feed-logic";

// SYNC_CHECK_ROOT lets the mutation test run this gate against a scratch mirror of the
// repo (prisma/ is owner-protected, so mutations never touch the real files).
const ROOT = process.env.SYNC_CHECK_ROOT ?? process.cwd();
const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) failures.push(message);
};
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

// ─── 1. Classification ───────────────────────────────────────────────────────

const schema = read("prisma/schema.prisma");
const models = new Map<string, string>();
for (const match of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) models.set(match[1], match[2]);

const synced = new Set(Object.keys(SYNCED_MODELS));
const watchedTargets = new Set(["ContentNode", ...synced]);
const related = new Set<string>();
for (const [name, body] of models) {
  if (name === "ContentNode") continue;
  for (const line of body.split("\n")) {
    const [, type] = line.trim().split(/\s+/);
    if (!type || !line.includes("@relation") || !line.includes("fields:")) continue;
    if (watchedTargets.has(type.replace(/[?[\]]/g, ""))) related.add(name);
  }
}
for (const name of related) {
  check(
    synced.has(name) || name in NOT_SYNCED,
    `classification: ${name} references ContentNode or a synced payload but is in neither SYNCED_MODELS nor NOT_SYNCED (lib/domain/sync/synced-models.ts)`,
  );
}
for (const name of [...synced, ...Object.keys(NOT_SYNCED)]) {
  check(models.has(name), `classification: ${name} is in the registry but not in schema.prisma (stale entry)`);
}
for (const name of synced) check(!(name in NOT_SYNCED), `classification: ${name} is both synced and not synced`);
for (const [name, reason] of Object.entries(NOT_SYNCED)) {
  check(reason.trim().length >= 10, `classification: ${name} needs a real reason for not syncing`);
}

// ─── 2. Triggers ─────────────────────────────────────────────────────────────

const migrationsDir = join(ROOT, "prisma/migrations");
const migrationSql = readdirSync(migrationsDir)
  .filter((d) => statSync(join(migrationsDir, d)).isDirectory())
  .sort()
  .map((d) => {
    const file = join(migrationsDir, d, "migration.sql");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  })
  .join("\n");
const sql = migrationSql.replace(/\s+/g, " ");

for (const [model, key] of Object.entries(SYNCED_MODELS)) {
  if (model === "ContentNode") continue;
  // "column->Table.column" keys reach their node through another table and get a
  // dedicated function (today only DataRowLink → content_sync_on_row_links).
  const fn = key.includes("->") ? "content_sync_on_row_links()" : `content_sync_on_rows('${key}')`;
  for (const [name, event, table] of [
    ["content_sync_ins", "INSERT", "NEW TABLE AS new_rows"],
    ["content_sync_upd", "UPDATE", "NEW TABLE AS new_rows"],
    ["content_sync_del", "DELETE", "OLD TABLE AS old_rows"],
  ]) {
    const expected = `CREATE TRIGGER "${name}" AFTER ${event} ON "${model}" REFERENCING ${table} FOR EACH STATEMENT EXECUTE FUNCTION ${fn};`;
    check(sql.includes(expected), `triggers: ${model} has no ${event} trigger keyed on '${key}' in prisma/migrations (expected: ${expected})`);
  }
}
check(
  sql.includes(`CREATE TRIGGER "content_sync_node" AFTER INSERT OR UPDATE ON "ContentNode"`),
  "triggers: ContentNode insert/update trigger (content_sync_node) is missing",
);
check(
  sql.includes(`CREATE TRIGGER "content_sync_purge" AFTER DELETE ON "ContentNode" REFERENCING OLD TABLE AS old_rows`),
  "triggers: ContentNode purge trigger (content_sync_purge) is missing",
);
check(
  sql.includes(`PERFORM content_sync_bump(OLD."parentId")`) && sql.includes(`PERFORM content_sync_bump(NEW."parentId")`),
  "triggers: ContentNode no longer bumps its old/new parent on membership changes (layout B gap 9)",
);
check(
  /SELECT DISTINCT o\."parentId" AS id FROM old_rows o/.test(sql),
  "triggers: the purge trigger no longer bumps the purged node's parent (layout B gap 9)",
);
const ignoredSql = SYNC_IGNORED_CONTENT_NODE_COLUMNS.map((c) => `- '${c}'`).join(" ");
check(
  sql.includes(`(to_jsonb(NEW) ${ignoredSql})`) && sql.includes(`(to_jsonb(OLD) ${ignoredSql})`),
  `triggers: the ContentNode trigger's ignored columns don't match SYNC_IGNORED_CONTENT_NODE_COLUMNS (${SYNC_IGNORED_CONTENT_NODE_COLUMNS.join(", ")})`,
);
check(!/DROP TRIGGER[^;]*content_sync/i.test(sql), "triggers: a migration drops a content_sync trigger");

// ─── 3–4. Raw writes and stray clients ───────────────────────────────────────

const SCAN = ["app", "lib", "extensions", "server", "components", "state"];
const SKIP = new Set(["node_modules", "generated", ".next", "dist"]);
function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js)$/.test(entry)) out.push(full);
  }
  return out;
}
const sourceFiles = SCAN.flatMap((d) => walk(join(ROOT, d)));
const syncedTableRe = new RegExp(`(?:UPDATE|INSERT\\s+INTO|DELETE\\s+FROM)\\s+"(${[...synced].join("|")})"`, "i");

for (const file of sourceFiles) {
  const rel = relative(ROOT, file);
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(/\$(?:execute|query)Raw(?:Unsafe)?\s*(?:`([\s\S]*?)`|\(([\s\S]{0,800}?)\))/g)) {
    const body = match[1] ?? match[2] ?? "";
    const hit = syncedTableRe.exec(body);
    if (hit) {
      check(
        rel in SYNC_RAW_WRITE_ALLOWLIST,
        `raw writes: ${rel} writes "${hit[1]}" with raw SQL; the counter can't see that. Use Prisma, or allowlist it with a reason in SYNC_RAW_WRITE_ALLOWLIST`,
      );
    }
  }
  if (/new PrismaClient\s*\(/.test(text)) {
    check(rel === "lib/database/client.ts", `clients: ${rel} creates its own PrismaClient, bypassing the sync counter; import { prisma } from "@/lib/database/client"`);
  }
}
for (const path of Object.keys(SYNC_RAW_WRITE_ALLOWLIST)) {
  check(existsSync(join(ROOT, path)), `raw writes: allowlisted ${path} no longer exists (stale entry)`);
}

// ─── 5–6. Wiring ─────────────────────────────────────────────────────────────

const cloudbuild = read("cloudbuild.hocuspocus.yaml");
check(
  /--(?:update-secrets|set-secrets|set-env-vars)=[^\n]*\bREDIS_URL=/.test(cloudbuild),
  "wiring: cloudbuild.hocuspocus.yaml doesn't pass REDIS_URL, so collaborative saves never bump the sync counter",
);
const client = read("lib/database/client.ts");
check(
  /withSyncChangeCounter\(createPrismaClient\(\)\)/.test(client) && /isSyncRelevantWrite\(/.test(client),
  "wiring: lib/database/client.ts no longer wraps the shared client with the sync counter extension",
);
const syncRoutes = walk(join(ROOT, "app/api/sync")).filter((f) => f.endsWith("route.ts"));
check(syncRoutes.length >= 2, "wiring: expected the sync routes under app/api/sync");
for (const file of syncRoutes) {
  const text = readFileSync(file, "utf8");
  check(/verifySyncBearer\(/.test(text), `wiring: ${relative(ROOT, file)} doesn't authenticate with verifySyncBearer`);
}
check(
  /isUuid\(id\)/.test(read("app/api/sync/items/[id]/content/route.ts")),
  "wiring: the content route must reject non-UUID ids before any query (layout B gap 8)",
);

// ─── 7. Pure rules ───────────────────────────────────────────────────────────

const now = Date.UTC(2026, 11, 2);
const fresh = { epoch: "1700", gen: "41", lastChangedAtMs: now - 10 * 60_000 };
const hot = { ...fresh, lastChangedAtMs: now - 30_000 };

check(decideFeed(null, "1700.41", now).queryDb, "decide: no counter must ask Postgres");
check(decideFeed(fresh, null, now).queryDb, "decide: a first poll (no token) must ask Postgres");
check(decideFeed(fresh, "1700.40", now).reason === "counter-moved", "decide: a moved counter must ask Postgres");
check(decideFeed(fresh, "1699.41", now).queryDb, "decide: a recreated counter (new epoch) must ask Postgres");
check(decideFeed(hot, "1700.41", now).reason === "hot-window", "decide: inside the hot window must ask Postgres");
check(!decideFeed(fresh, "1700.41", now).queryDb, "decide: unchanged and quiet must NOT ask Postgres");
check(decideFeed(fresh, "1700.41", now).quietForMs === 10 * 60_000, "decide: quietFor must be now − lastChangedAt");
check(HOT_WINDOW_MS > 60_000 + 5_000, "decide: HOT_WINDOW must exceed the post-change poll (60 s) + bump debounce (5 s)");

const cursor = { seq: "9007199254740993", issuedAtMs: now };
check(decodeCursor(encodeCursor(cursor), now)?.seq === cursor.seq, "cursor: round-trip loses a BIGINT sequence");
check(decodeCursor("", now)?.seq === "0", "cursor: empty means from the beginning");
check(decodeCursor("12", now) === null && decodeCursor("x.1", now) === null, "cursor: malformed cursors must be rejected");
check(decodeCursor(encodeCursor({ ...cursor, caughtUp: true }), now)?.caughtUp === true, "cursor: the caught-up mark must round-trip");
check(decodeCursor(encodeCursor(cursor), now)?.caughtUp === false, "cursor: a mid-walk cursor must not read as caught up");
check(decodeCursor("225.1764960000", now)?.caughtUp === false, "cursor: a cursor issued before the mark must not read as caught up");
check(decodeCursor("225.1764960000.x", now) === null, "cursor: an unknown suffix is malformed");
const quiet = decideFeed(fresh, "1700.41", now);
check(!mayAnswerUnchanged({ seq: "225", issuedAtMs: now, caughtUp: false }, quiet), "quiet: a client mid-walk must keep reading, however quiet the garden (stuck at seq 225)");
check(!mayAnswerUnchanged({ seq: "0", issuedAtMs: now, caughtUp: false }, quiet), "quiet: a first enumeration always reads");
check(mayAnswerUnchanged({ seq: "1996", issuedAtMs: now, caughtUp: true }, quiet), "quiet: a caught-up client on a quiet garden skips Postgres");
check(!mayAnswerUnchanged({ seq: "1996", issuedAtMs: now, caughtUp: true }, decideFeed(fresh, "1700.40", now)), "quiet: a moved counter always reads");
check(
  isCursorExpired({ seq: "5", issuedAtMs: now - CURSOR_MAX_AGE_MS - 1 }, now) && !isCursorExpired({ seq: "0", issuedAtMs: 0 }, now),
  "cursor: expiry must apply to old cursors, never to a first enumeration",
);

const note = "0b3c6a3e-6f5e-4f6a-9b7d-2f0c8d1e4a5b";
check(noteIdOfContents(contentsId(note)) === note, "ids: :contents must map back to its note");
check(storableParentId(contentsId(note)) === note, "ids: a :contents parent must be stored as its note (gap 8)");
check(storableParentId("root") === null && storableParentId(`${note}:x`) === null, "ids: non-UUID parents must be refused (gap 8)");
check(noteIdOfContents("not-a-uuid:contents") === null, "ids: a non-UUID before :contents is not a note");

check(finderName({ title: "Plan", contentType: "note" }) === "Plan.dgnote", "names: notes are .dgnote");
check(finderName({ title: "Plan.dgnote", contentType: "note" }) === "Plan.dgnote", "names: no doubled extension");
check(finderName({ title: "Jobs", contentType: "data" }) === "Jobs.csv", "names: databases are .csv");
check(finderName({ title: "Site", contentType: "external" }) === "Site.webloc", "names: bookmarks are .webloc");
check(finderName({ title: "a/b:c", contentType: "folder" }) === "a-b-c", "names: / and : are replaced");
check(finderName({ title: "Report", contentType: "file", fileExtension: ".pdf" }) === "Report.pdf", "names: files keep their extension");
check(contentsFolderName("Plan.dgnote") === "Plan" && contentsFolderName("Report.pdf") === "Report", "names: contents folder = holder name without extension (gap 17)");

const visible = { contentType: "note", role: "primary", deletedAt: null, inScope: true };
check(isVisibleInFinder(visible), "visibility: a primary note in scope is visible");
check(!isVisibleInFinder({ ...visible, role: "referenced" }), "visibility: referenced content stays hidden");
check(!isVisibleInFinder({ ...visible, deletedAt: new Date() }), "visibility: trashed content is a deletion");
check(!isVisibleInFinder({ ...visible, contentType: "hope" }), "visibility: stub types stay out of Finder");
check(!isVisibleInFinder({ ...visible, inScope: false }), "visibility: out-of-scope content is a deletion");

const plan = { title: "Q3: plan / review", contentType: "note" as const };
check(titleForRename("Q3- plan - review.dgnote", plan) === null, "rename: the name Finder shows must NOT rewrite the stored title");
check(titleForRename("Q3- plan - review (2).dgnote", plan) === null, "rename: the extension's (n) suffix is not a rename");
check(titleForRename("Budget.dgnote", plan) === "Budget", "rename: a note's .dgnote is stripped");
check(titleForRename("Q4:Q1.dgnote", plan) === "Q4/Q1", "rename: ':' on disk is a typed '/'");
check(titleForRename("Plan.md", plan) === "Plan.md", "rename: a foreign extension stays in the title");
check(titleForRename("deploy.sh", { title: "build.sh", contentType: "code", language: "shell" }) === "deploy.sh", "rename: a title that carried its extension keeps one");
check(titleForRename("feed.ts", { title: "feed-logic", contentType: "code", language: "typescript" }) === "feed", "rename: an added code extension is stripped");
check(titleForRename("Doctor visits", { title: "Doctor visits", contentType: "note" }, { contentsFolder: true }) === null, "rename: an unchanged :contents name is not a rename");
check(titleForRename("Clinic", { title: "Doctor visits", contentType: "note" }, { contentsFolder: true }) === "Clinic", "rename: renaming :contents renames its note (gap 2)");
check(titleForRename("Résumé.dgnote", { title: "Résumé", contentType: "note" }) === null, "rename: an NFD spelling of the same name is not a rename");

check(finderPlacement({ ...visible, deletedAt: new Date(), trashedViaFinder: true }) === "trash", "trash: Finder-trashed content sits in Finder's Trash");
check(finderPlacement({ ...visible, deletedAt: new Date() }) === "gone", "trash: web-trashed content must stay OUT of Finder's Trash (D10)");
check(finderPlacement({ ...visible, role: "referenced", deletedAt: new Date(), trashedViaFinder: true }) === "gone", "trash: hidden content stays hidden in the trash too");
check(finderPlacement(visible) === "live", "trash: live content is live");

const pageAt = { covered: 25, total: 500, elapsedMs: 0, budgetMs: FEED_TIME_BUDGET_MS, cursorAdvanced: true };
check(!shouldEndPage(pageAt), "page: a page inside its budget keeps going");
check(shouldEndPage({ ...pageAt, elapsedMs: FEED_TIME_BUDGET_MS }), "page: a page past its budget ends early (first sync converges)");
check(!shouldEndPage({ ...pageAt, elapsedMs: FEED_TIME_BUDGET_MS, cursorAdvanced: false }), "page: never end before the cursor moves (hot-window rows would loop forever)");
check(shouldEndPage({ ...pageAt, covered: 500, cursorAdvanced: false }), "page: a fully covered page ends");
check(FEED_TIME_BUDGET_MS <= 30_000, "page: the budget stays inside the extension's /changes timeout");

check(isSyncRelevantWrite("NotePayload", "update", { data: { tiptapJson: {} } }), "counter: payload writes bump");
check(!isSyncRelevantWrite("NotePayload", "findMany", {}), "counter: reads never bump");
check(!isSyncRelevantWrite("ContentNode", "update", { data: { displayOrder: 3 } }), "counter: a reorder alone doesn't bump");
check(isSyncRelevantWrite("ContentNode", "update", { data: { displayOrder: 3, title: "x" } }), "counter: reorder + rename bumps");
check(!isSyncRelevantWrite("ContentTag", "create", {}), "counter: unsynced models don't bump");

// ─── Report ──────────────────────────────────────────────────────────────────

if (failures.length > 0) {
  console.error(`sync:check — ${failures.length} failure(s):\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(
  `sync:check — OK (${related.size} related models classified, ${synced.size} synced tables with triggers, ${sourceFiles.length} files scanned for raw writes/clients, feed rules)`,
);
