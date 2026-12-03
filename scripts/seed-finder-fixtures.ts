/**
 * A realistic test garden for the Finder location (FILE-PROVIDER-PLAN "Read-first").
 *
 * Folders several levels deep, notes that hold notes (layout B, two levels), databases,
 * bookmarks, code and HTML, daily notes, and the awkward cases Finder must survive:
 * case clashes, Unicode-normalisation clashes, "/" and ":" in titles, a very long title,
 * an empty folder, a note whose only content is private, and content Finder must NOT show
 * (a referenced note and a trashed note).
 *
 * Writes through the shared Prisma client, as the app does, so the Finder sync counter
 * moves. Idempotent: everything it makes lives under the "Finder fixtures" folder, which
 * it replaces on each run.
 *
 * LOCAL ONLY — refuses any DATABASE_URL that isn't localhost.
 *
 * Run: node --env-file=.env.local --import tsx scripts/seed-finder-fixtures.ts [owner-email]
 */

import { prisma } from "../lib/database/client";

const host = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (!["localhost", "127.0.0.1"].includes(host)) {
  console.error(`seed-finder-fixtures — refusing: DATABASE_URL host is "${host || "unset"}", not localhost`);
  process.exit(1);
}

type Json = Record<string, unknown>;
const p = (text: string): Json => ({ type: "paragraph", content: [{ type: "text", text }] });
const h = (level: number, text: string): Json => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
const ul = (...items: string[]): Json => ({
  type: "bulletList",
  content: items.map((t) => ({ type: "listItem", content: [p(t)] })),
});
const doc = (...content: Json[]): Json => ({ type: "doc", content });

let ownerId = "";
let counter = 0;
const slug = (title: string) =>
  `finder-fixture-${++counter}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;

async function folder(title: string, parentId: string | null) {
  return prisma.contentNode.create({
    data: { ownerId, title, slug: slug(title), contentType: "folder", parentId, folderPayload: { create: {} } },
  });
}

async function note(title: string, parentId: string | null, body: Json, extra: { role?: "referenced"; deletedAt?: Date } = {}) {
  return prisma.contentNode.create({
    data: {
      ownerId, title, slug: slug(title), contentType: "note", parentId, ...extra,
      notePayload: { create: { tiptapJson: body as object } },
    },
  });
}

async function bookmark(title: string, parentId: string | null, url: string) {
  return prisma.contentNode.create({
    data: { ownerId, title, slug: slug(title), contentType: "external", parentId, externalPayload: { create: { url } } },
  });
}

async function code(title: string, parentId: string | null, language: string, source: string) {
  return prisma.contentNode.create({
    data: { ownerId, title, slug: slug(title), contentType: "code", parentId, codePayload: { create: { code: source, language } } },
  });
}

async function html(title: string, parentId: string | null, markup: string) {
  return prisma.contentNode.create({
    data: { ownerId, title, slug: slug(title), contentType: "html", parentId, htmlPayload: { create: { html: markup } } },
  });
}

async function database(title: string, parentId: string | null, columns: string[], rows: string[][]) {
  const node = await prisma.contentNode.create({
    data: { ownerId, title, slug: slug(title), contentType: "data", parentId, dataPayload: { create: {} } },
  });
  const keys = columns.map((_, i) => `c${i}`);
  await prisma.dataColumn.createMany({
    data: columns.map((name, i) => ({ tableId: node.id, key: keys[i], name, type: "text" as const, position: String.fromCharCode(97 + i) })),
  });
  await prisma.dataRow.createMany({
    data: rows.map((cells, r) => ({
      tableId: node.id,
      sortKey: `r${String(r).padStart(3, "0")}`,
      data: Object.fromEntries(cells.map((v, i) => [keys[i], v])),
    })),
  });
  return node;
}

async function main() {
  const email = process.argv[2] ?? "admin@example.com";
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`no user ${email}`);
  ownerId = user.id;

  // Replace any previous run (hard delete: these are fixtures).
  const old = await prisma.contentNode.findMany({ where: { ownerId, slug: { startsWith: "finder-fixture-" } }, select: { id: true } });
  if (old.length) await prisma.contentNode.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });

  const root = await folder("Finder fixtures", null);

  // Areas — folders three levels deep, databases, a note that holds notes.
  const areas = await folder("Areas", root.id);
  const health = await folder("Health", areas.id);
  await note("Sleep log", health.id, doc(h(1, "Sleep log"), ul("Mon — 7h 10m", "Tue — 6h 45m", "Wed — 8h 02m")));
  await database("Workouts", health.id, ["Date", "Activity", "Minutes"], [
    ["2026-11-28", "Run", "35"], ["2026-11-29", "Swim", "40"], ["2026-11-30", "Rest", "0"], ["2026-12-01", "Bike, hills", "55"],
  ]);
  const visits = await note("Doctor visits", health.id, doc(p("One note per visit, nested under this one.")));
  await note("2026-03 Checkup", visits.id, doc(p("All clear.")));
  await note("2026-09 Follow-up", visits.id, doc(p("Bloodwork normal.")));
  const finance = await folder("Finance", areas.id);
  await database("Budget 2027", finance.id, ["Category", "Monthly"], [["Rent", "1,850"], ["Food", "600"], ["Transit \"pass\"", "95"]]);
  const taxes = await folder("Taxes", finance.id);
  await note("Receipts", taxes.id, doc(p("Scan everything before April.")));

  // A project: notes holding notes two levels deep, code, HTML, a bookmark.
  const project = await folder("Digital Garden", root.id);
  const roadmap = await note("Roadmap", project.id, doc(h(1, "Roadmap"), p("Phases live inside this note.")));
  await note("Phase 1", roadmap.id, doc(p("Server read API — done.")));
  const phase2 = await note("Phase 2", roadmap.id, doc(p("Writes and the merge.")));
  await note("Open questions", phase2.id, doc(ul("Delete rule — ask each time", "Conflicts — keep both")));
  await note("Architecture", project.id, doc(h(2, "Shape"), p("Triggers keep the cursor; Redis answers the quiet polls.")));
  await code("build.sh", project.id, "shell", "#!/bin/sh\nset -e\npnpm build\n");
  await code("feed-logic", project.id, "typescript", "export const HOT_WINDOW_MS = 2 * 60 * 1000;\n");
  await html("landing", project.id, "<!doctype html><title>Garden</title><h1>Hello from the garden</h1>");
  await bookmark("File Provider docs", project.id, "https://developer.apple.com/documentation/fileprovider");

  // Reading — bookmarks and a list.
  const reading = await folder("Reading", root.id);
  await bookmark("Pinning in iCloud Drive", reading.id, "https://eclecticlight.co/2026/10/13/pin-files-in-icloud-drive/");
  await bookmark("Query & fragment", reading.id, "https://example.com/search?q=garden&lang=en#results");
  await note("Reading list", reading.id, doc(ul("The Timeless Way of Building", "How Buildings Learn")));

  // Journal — daily notes.
  const journal = await folder("Journal", root.id);
  for (const day of ["2026-12-01", "2026-12-02", "2026-12-03"]) await note(day, journal.id, doc(p(`Entry for ${day}.`)));

  // Edge cases Finder must survive.
  const edge = await folder("Edge cases", root.id);
  await note("notes", edge.id, doc(p("lower-case title")));
  await note("Notes", edge.id, doc(p("Same name, different case — APFS treats them as one name.")));
  await note("Résumé", edge.id, doc(p("Precomposed é (NFC).")));
  await note("Résumé", edge.id, doc(p("Decomposed é (NFD) — the same name on disk.")));
  await note("Q3: plan / review", edge.id, doc(p("A title with a colon and a slash.")));
  await note("Café ☕ — naïve façade", edge.id, doc(p("Accents, an em dash and an emoji.")));
  await note("A very long title ".repeat(6).trim(), edge.id, doc(p("Over a hundred characters long.")));
  await folder("Empty folder", edge.id);
  await note("Only private", edge.id, doc({ type: "privateBlock", content: [p("Everything here is private.")] }));
  await note("Hidden reference", edge.id, doc(p("Role referenced — must NOT appear in Finder.")), { role: "referenced" });
  await note("Trashed note", edge.id, doc(p("Soft-deleted — must NOT appear in Finder.")), { deletedAt: new Date() });

  await prisma.$disconnect();
  console.log(`seed-finder-fixtures — OK (${counter} items under "Finder fixtures")`);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
