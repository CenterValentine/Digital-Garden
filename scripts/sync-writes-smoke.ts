/**
 * End-to-end smoke for the Finder write API (FILE-PROVIDER-SYNC-API D10) — over HTTP,
 * against a running dev server, as the extension will call it.
 *
 * Needs the Finder fixtures (scripts/seed-finder-fixtures.ts) and a `garden:sync` token for
 * their owner. Every change it makes is undone before it exits; the one purge it tests is on
 * a throwaway note it creates. LOCAL ONLY — refuses a non-localhost DATABASE_URL or server.
 *
 * Run: SYNC_SMOKE_URL=http://localhost:3017 SYNC_SMOKE_TOKEN=<token> \
 *        node --env-file=.env.local --import tsx --import ./scripts/lib/stub-server-only.mjs \
 *        scripts/sync-writes-smoke.ts
 */

import { prisma } from "../lib/database/client";

const base = process.env.SYNC_SMOKE_URL ?? "http://localhost:3015";
const token = process.env.SYNC_SMOKE_TOKEN ?? "";
const dbHost = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (!["localhost", "127.0.0.1"].includes(dbHost) || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  console.error("sync-writes-smoke — refusing: local database and local server only");
  process.exit(1);
}
if (!token) {
  console.error("sync-writes-smoke — set SYNC_SMOKE_TOKEN to a garden:sync token for the fixtures' owner");
  process.exit(1);
}

interface Item {
  id: string;
  parentId: string;
  name: string;
}
interface WriteReply {
  item: Item | null;
  items: Item[];
  deletions: string[];
  error?: string;
  message?: string;
}

let failures = 0;
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${message}`);
  if (!ok) failures++;
};

async function call(method: "PATCH" | "DELETE", id: string, body?: unknown): Promise<{ status: number; reply: WriteReply }> {
  const res = await fetch(`${base}/api/sync/items/${encodeURIComponent(id)}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, reply: (await res.json()) as WriteReply };
}
const patch = (id: string, body: unknown) => call("PATCH", id, body);

async function main() {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: "admin@example.com" }, select: { id: true } });
  const by = async (title: string) =>
    prisma.contentNode.findFirstOrThrow({
      where: { ownerId: user.id, title, slug: { startsWith: "finder-fixture-" }, deletedAt: null },
      select: { id: true, parentId: true, title: true, slug: true },
    });
  const [receipts, taxes, health, areas, visits] = await Promise.all(
    ["Receipts", "Taxes", "Health", "Areas", "Doctor visits"].map(by),
  );
  const visitsContents = `${visits.id}:contents`;

  // ── Auth and ids ──
  const anon = await fetch(`${base}/api/sync/items/${receipts.id}`, { method: "PATCH", body: "{}" });
  check(anon.status === 401, "no token → 401");
  check((await patch("not-a-uuid", {})).status === 400, "non-UUID id → 400 before any uuid query");
  check((await patch("00000000-0000-0000-0000-000000000000", { name: "x" })).status === 404, "unknown id → 404");

  // ── Rename ──
  let r = await patch(receipts.id, { name: "Receipts 2026.dgnote" });
  check(r.status === 200 && r.reply.item?.name === "Receipts 2026.dgnote", "rename: answers with the renamed item");
  check((await prisma.contentNode.findUniqueOrThrow({ where: { id: receipts.id } })).title === "Receipts 2026", "rename: title stored without .dgnote");
  r = await patch(receipts.id, { name: "Receipts 2026 (2).dgnote" });
  check((await prisma.contentNode.findUniqueOrThrow({ where: { id: receipts.id } })).title === "Receipts 2026", "rename: the (n) suffix is not a rename");
  r = await patch(receipts.id, { name: "Receipts.dgnote" });
  check(r.reply.item?.name === "Receipts.dgnote", "rename: and back");

  // ── Move ──
  r = await patch(receipts.id, { parentId: health.id });
  check(r.status === 200 && r.reply.item?.parentId === health.id, "move: into another folder");
  check(r.reply.items.some((i) => i.id === taxes.id) && r.reply.items.some((i) => i.id === health.id), "move: answers with both parents too");
  r = await patch(receipts.id, { parentId: visitsContents });
  check(r.reply.item?.parentId === visitsContents, "move: into a note's :contents stores under the note (gap 8)");
  check((await prisma.contentNode.findUniqueOrThrow({ where: { id: receipts.id } })).parentId === visits.id, "move: parentId is the note itself");
  r = await patch(receipts.id, { parentId: taxes.id });
  check(r.reply.item?.parentId === taxes.id, "move: and back");
  r = await patch(areas.id, { parentId: health.id });
  check(r.status === 400, `move: a cycle is refused (${r.reply.message})`);
  r = await patch(receipts.id, { parentId: "trashy" });
  check(r.status === 400, "move: a non-id destination is refused");

  // ── Trash ↔ Put Back ──
  r = await patch(receipts.id, { trashed: true });
  check(r.reply.item?.parentId === "trash", "trash: the item answers from Finder's Trash");
  const bin = await prisma.trashBin.findUnique({ where: { contentId: receipts.id } });
  check((bin?.contentSnapshot as { via?: string } | null)?.via === "finder", "trash: the trash entry records via=finder");
  r = await patch(receipts.id, { trashed: false });
  check(r.reply.item?.parentId === taxes.id, "put back: returns to its folder");
  check((await prisma.trashBin.findUnique({ where: { contentId: receipts.id } })) === null, "put back: the trash entry is gone");

  // ── :contents acts on its note ──
  r = await patch(visitsContents, { name: "Clinic" });
  check(r.reply.item?.name === "Clinic", "contents: renaming the folder renames its half");
  check((await prisma.contentNode.findUniqueOrThrow({ where: { id: visits.id } })).title === "Clinic", "contents: …by renaming the note (gap 2)");
  check(r.reply.items.some((i) => i.id === visits.id && i.name === "Clinic.dgnote"), "contents: the note's half comes back in the same answer");
  await patch(visitsContents, { name: "Doctor visits" });
  const kids = await prisma.contentNode.findMany({ where: { parentId: visits.id, deletedAt: null }, select: { id: true } });
  r = await patch(visitsContents, { trashed: true });
  const trashedKids = await prisma.contentNode.findMany({ where: { id: { in: kids.map((k) => k.id) } }, select: { deletedAt: true } });
  check(trashedKids.every((k) => k.deletedAt !== null) && new Set(trashedKids.map((k) => k.deletedAt?.getTime())).size === 1, "contents: trash trashes the children at ONE instant");
  check((await prisma.contentNode.findUniqueOrThrow({ where: { id: visits.id } })).deletedAt === null, "contents: …and the note stays");
  r = await patch(visitsContents, { trashed: false });
  check((await prisma.contentNode.count({ where: { id: { in: kids.map((k) => k.id) }, deletedAt: null } })) === kids.length, "contents: put back restores exactly them");

  // ── Delete: permanent only from the trash ──
  const scratch = await prisma.contentNode.create({
    data: { ownerId: user.id, title: "Smoke scratch", slug: `sync-writes-smoke-${Date.now()}`, contentType: "note", parentId: taxes.id, notePayload: { create: { tiptapJson: { type: "doc", content: [] } } } },
  });
  r = await call("DELETE", scratch.id);
  check(r.reply.item?.parentId === "trash" && (await prisma.contentNode.findUnique({ where: { id: scratch.id } })) !== null, "delete: a live item is trashed, not purged");
  r = await call("DELETE", scratch.id);
  check(r.status === 200 && (await prisma.contentNode.findUnique({ where: { id: scratch.id } })) === null, "delete: from the trash it is purged");
  check(r.reply.deletions.includes(scratch.id), "delete: answers with the deletion");
  r = await call("DELETE", scratch.id);
  check(r.status === 200, "delete: deleting what's already gone succeeds (Finder stops asking)");

  // ── Web-trashed content never enters Finder's Trash ──
  const webTrashed = await prisma.contentNode.create({
    data: { ownerId: user.id, title: "Web trashed", slug: `sync-writes-smoke-web-${Date.now()}`, contentType: "note", parentId: taxes.id, deletedAt: new Date(), notePayload: { create: { tiptapJson: { type: "doc", content: [] } } } },
  });
  await prisma.trashBin.create({ data: { contentId: webTrashed.id, deletedBy: user.id, scheduledDeletion: new Date(Date.now() + 864e5), contentSnapshot: { title: "Web trashed" } } });
  r = await call("DELETE", webTrashed.id);
  check((await prisma.contentNode.findUnique({ where: { id: webTrashed.id } })) !== null, "delete: content the WEB trashed is never purged from Finder (D10)");
  check(!r.reply.items.some((i) => i.id === webTrashed.id), "trash: web-trashed content is not shown in Finder's Trash");
  await prisma.trashBin.deleteMany({ where: { contentId: webTrashed.id } });
  await prisma.contentNode.delete({ where: { id: webTrashed.id } });

  // ── Create ──
  const create = async (query: string, body?: string, type?: string) => {
    const res = await fetch(`${base}/api/sync/items?${query}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...(type ? { "x-file-type": type } : {}) },
      body,
    });
    return { status: res.status, reply: (await res.json()) as WriteReply };
  };
  const made: string[] = [];
  let c = await create(`parentId=${taxes.id}&kind=folder&name=${encodeURIComponent("Smoke folder")}`);
  check(c.status === 200 && c.reply.item?.name === "Smoke folder" && c.reply.item.parentId === taxes.id, "create: a folder");
  if (c.reply.item) made.push(c.reply.item.id);
  c = await create(`parentId=${taxes.id}&kind=file&name=${encodeURIComponent("Smoke note.dgnote")}`, "# Hello\n\nFrom Finder.");
  check(c.status === 200 && c.reply.item?.name === "Smoke note.dgnote", "create: a .dgnote becomes a note");
  if (c.reply.item) {
    made.push(c.reply.item.id);
    const note = await prisma.contentNode.findUniqueOrThrow({ where: { id: c.reply.item.id }, select: { title: true, contentType: true } });
    check(note.title === "Smoke note" && note.contentType === "note", "create: …titled without .dgnote");
  }
  c = await create(`parentId=${visitsContents}&kind=file&name=${encodeURIComponent("scan.txt")}`, "hello from Finder", "text/plain");
  check(c.status === 200 && c.reply.item?.parentId === visitsContents && c.reply.item.size === 17, "create: a file inside a note's :contents (stored under the note)");
  if (c.reply.item) made.push(c.reply.item.id);
  c = await create(`parentId=${taxes.id}&kind=file&name=.DS_Store`, "x");
  check(c.status === 400 && c.reply.message === "excluded", "create: Finder housekeeping files are excluded");
  c = await create(`parentId=${receipts.id}&kind=folder&name=x`);
  check(c.status === 200 && c.reply.item?.parentId === `${receipts.id}:contents`, "create: inside a note → the note holds it (layout B)");
  if (c.reply.item) made.push(c.reply.item.id);
  for (const id of made) {
    await call("DELETE", id); // → trash
    await call("DELETE", id); // → purge
  }
  check((await prisma.contentNode.count({ where: { id: { in: made } } })) === 0, "create: cleaned up");

  // Leave the fixture exactly as seeded (renames mint fresh slugs).
  await prisma.contentNode.update({ where: { id: receipts.id }, data: { slug: receipts.slug } });
  await prisma.contentNode.update({ where: { id: visits.id }, data: { slug: visits.slug } });

  await prisma.$disconnect();
  if (failures > 0) {
    console.error(`\nsync-writes-smoke — ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("\nsync-writes-smoke — OK");
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
