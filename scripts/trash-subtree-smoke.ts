/**
 * Smoke for SUBTREE trash (lib/features/trash/subtree.ts) against a LOCAL
 * database. Builds a small tree, trashes / restores / purges it through the
 * real service functions, and asserts the rows end up where they should.
 * Cleans up after itself; touches no other rows (the nightly cron is NOT
 * run, because it would purge the developer's own expired trash).
 *
 *   DATABASE_URL=<local> npx tsx --require ./scripts/lib/stub-server-only.cjs scripts/trash-subtree-smoke.ts
 *
 * The preload makes the `server-only` import a no-op.
 * Refuses to run against anything but localhost.
 */
import assert from "node:assert/strict";
import { prisma } from "@/lib/database/client";
import { listTrash, restoreTrashItem, purgeTrashItem } from "@/lib/features/trash/service";
import { trashDescendants, hardDeleteSubtree } from "@/lib/features/trash/subtree";

const host = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(`Refusing to run: DATABASE_URL host is "${host || "(unset)"}", not localhost.`);
  process.exit(1);
}

let passed = 0;
function ok(label: string, cond: boolean) {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

async function note(ownerId: string, title: string, parentId: string | null) {
  return prisma.contentNode.create({
    data: {
      ownerId,
      title,
      slug: `smoke-trash-${title.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}`,
      contentType: "note",
      parentId,
      notePayload: { create: { tiptapJson: { type: "doc", content: [] } } },
    },
    select: { id: true },
  });
}

async function softDelete(id: string, userId: string, at: Date) {
  await prisma.contentNode.update({ where: { id }, data: { deletedAt: at, deletedBy: userId } });
}

async function alive(id: string): Promise<boolean | null> {
  const row = await prisma.contentNode.findUnique({ where: { id }, select: { deletedAt: true } });
  return row ? row.deletedAt === null : null; // null = row gone
}

async function main() {
  const user = await prisma.user.findFirst({ select: { id: true } });
  if (!user) throw new Error("no user in the local database");
  const uid = user.id;

  const folder = await prisma.contentNode.create({
    data: {
      ownerId: uid,
      title: "Smoke trash folder",
      slug: `smoke-trash-folder-${Date.now()}`,
      contentType: "folder",
      folderPayload: { create: {} },
    },
    select: { id: true },
  });
  try {
    // Folder > Plan (note) > Step (note) > Detail (note); Plan > Old (trashed earlier)
    const plan = await note(uid, "Plan", folder.id);
    const step = await note(uid, "Step", plan.id);
    const detail = await note(uid, "Detail", step.id);
    const old = await note(uid, "Old", plan.id);
    const earlier = new Date(Date.now() - 60_000);
    await softDelete(old.id, uid, earlier);

    console.log("Trash a note that holds content");
    const at = new Date();
    await softDelete(plan.id, uid, at);
    const stamped = await trashDescendants(plan.id, uid, at);
    ok("both live descendants stamped", stamped.length === 2);
    ok("child is trashed", (await alive(step.id)) === false);
    ok("grandchild is trashed", (await alive(detail.id)) === false);
    const oldRow = await prisma.contentNode.findUnique({ where: { id: old.id }, select: { deletedAt: true } });
    ok("separately-trashed child keeps its own instant", oldRow?.deletedAt?.getTime() === earlier.getTime());

    console.log("Trash listing");
    const items = await listTrash(uid);
    const planItem = items.find((i) => i.id === plan.id);
    ok("the note is listed", !!planItem);
    ok("its contents are counted, not listed", planItem?.containedCount === 2 && !items.some((i) => i.id === step.id || i.id === detail.id));
    ok("the earlier delete is listed on its own", items.some((i) => i.id === old.id));

    console.log("Restore");
    ok("restore succeeds", await restoreTrashItem(uid, "content", plan.id));
    ok("note is back", (await alive(plan.id)) === true);
    ok("child is back", (await alive(step.id)) === true);
    ok("grandchild is back", (await alive(detail.id)) === true);
    ok("earlier delete stays in the trash", (await alive(old.id)) === false);

    console.log("Purge now");
    const at2 = new Date();
    await softDelete(plan.id, uid, at2);
    await trashDescendants(plan.id, uid, at2);
    ok("purge succeeds", await purgeTrashItem(uid, "content", plan.id));
    for (const [label, id] of [["note", plan.id], ["child", step.id], ["grandchild", detail.id], ["earlier delete", old.id]] as const) {
      ok(`${label} row is gone`, (await alive(id)) === null);
    }

    console.log("Legacy shape: trashed parent with a LIVE child (what prod holds)");
    const legacy = await note(uid, "Legacy", folder.id);
    const legacyChild = await note(uid, "Legacy child", legacy.id);
    await softDelete(legacy.id, uid, new Date(Date.now() - 40 * 86_400_000));
    let oldWayFailed = false;
    try {
      await prisma.contentNode.deleteMany({ where: { id: { in: [legacy.id] } } });
    } catch {
      oldWayFailed = true;
    }
    ok("the old row-only delete fails on the parent→child FK (the bug)", oldWayFailed);
    const removed = await hardDeleteSubtree(legacy.id);
    ok("subtree delete removes parent and live child in one statement", removed === 2);
    ok("legacy child row is gone", (await alive(legacyChild.id)) === null);
  } finally {
    await hardDeleteSubtree(folder.id);
  }
  console.log(`\n${passed} checks passed.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
