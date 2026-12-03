/**
 * One-time: bring existing trash in line with SUBTREE trash
 * (lib/features/trash/subtree.ts, 2026-12-02), and preview what the next
 * nightly purge will remove.
 *
 * Before the fix, deleting an item soft-deleted only its own row. Its
 * children stayed live: hidden in the tree, yet still found by search, MCP
 * and AI reads. They also blocked the purge: `Hierarchy` is NO ACTION, so the
 * cron's one deleteMany failed and nothing has been purged since
 * (prod 2026-12-02: 463 rows past the window, oldest 2026-01-24; 21 live rows
 * under a trashed ancestor).
 *
 * --apply stamps every live row that sits under a trashed ancestor with that
 * NEAREST ancestor's `deletedAt` and `deletedBy`. That's the shape a delete
 * makes now, so restoring the ancestor brings them back and search stops
 * finding them. Nothing is hard-deleted by this script.
 *
 * The dry run (default) lists both:
 *   1. the live rows that would be stamped, grouped by their trashed ancestor;
 *   2. what the NEXT cron run will permanently delete once the fix is
 *      deployed (every row past the window, plus everything under it). Read
 *      it before deploying: restore anything you want back first.
 *
 *   DATABASE_URL=… npx tsx scripts/trash-subtree-backfill.ts           # dry run
 *   DATABASE_URL=… npx tsx scripts/trash-subtree-backfill.ts --apply   # stamp
 *
 * Pass DATABASE_URL alone; never source .env.local wholesale (it also holds
 * the production URL).
 */
import { prisma } from "@/lib/database/client";

const APPLY = process.argv.includes("--apply");
const RETENTION_DAYS = 30;

function maskedHost(url: string | undefined): string {
  if (!url) return "(DATABASE_URL not set)";
  try {
    const u = new URL(url);
    return `${u.hostname}${u.port ? `:${u.port}` : ""}/${u.pathname.replace(/^\//, "")}`;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

interface HiddenTop {
  id: string;
  title: string;
  parentId: string;
  parentTitle: string;
  parentDeletedAt: Date;
  parentDeletedBy: string | null;
}

async function main() {
  console.log(`Database: ${maskedHost(process.env.DATABASE_URL)}`);
  console.log(APPLY ? "Mode: APPLY — hidden rows will be stamped\n" : "Mode: dry run (pass --apply to stamp)\n");

  // 1. Live rows directly under a trashed parent: the tops of hidden subtrees.
  const tops = await prisma.$queryRaw<HiddenTop[]>`
    SELECT c.id, c.title, p.id AS "parentId", p.title AS "parentTitle",
           p."deletedAt" AS "parentDeletedAt", p."deletedBy" AS "parentDeletedBy"
    FROM "ContentNode" c JOIN "ContentNode" p ON p.id = c."parentId"
    WHERE c."deletedAt" IS NULL AND p."deletedAt" IS NOT NULL
    ORDER BY p."deletedAt" ASC
  `;

  let stamped = 0;
  for (const top of tops) {
    // Live-only descent: a trashed row below has its own instant, and its own
    // live children are tops of their own (handled by their own iteration).
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE sub AS (
        SELECT id FROM "ContentNode" WHERE id = ${top.id}::uuid
        UNION
        SELECT c.id FROM "ContentNode" c JOIN sub s ON c."parentId" = s.id
        WHERE c."deletedAt" IS NULL
      )
      SELECT id FROM sub
    `;
    const ids = rows.map((r) => r.id);
    const ageDays = Math.floor((Date.now() - top.parentDeletedAt.getTime()) / 86_400_000);
    console.log(
      `  "${top.title}" + ${ids.length - 1} below → under trashed "${top.parentTitle}" ` +
        `(trashed ${ageDays}d ago${ageDays >= RETENTION_DAYS ? ", PAST the window" : ""})`,
    );
    if (APPLY) {
      const { count } = await prisma.contentNode.updateMany({
        where: { id: { in: ids }, deletedAt: null },
        data: { deletedAt: top.parentDeletedAt, deletedBy: top.parentDeletedBy },
      });
      stamped += count;
    } else {
      stamped += ids.length;
    }
  }
  console.log(`\n${APPLY ? "Stamped" : "Would stamp"} ${stamped} live row(s) under ${tops.length} trashed parent(s).\n`);

  // 2. Preview of the next purge.
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
  const expired = await prisma.contentNode.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true, parentId: true, title: true, contentType: true, deletedAt: true },
    orderBy: { deletedAt: "asc" },
  });
  const expiredIds = new Set(expired.map((n) => n.id));
  const roots = expired.filter((n) => !n.parentId || !expiredIds.has(n.parentId));
  let total = 0;
  for (const root of roots) {
    const [{ n }] = await prisma.$queryRaw<Array<{ n: bigint }>>`
      WITH RECURSIVE sub AS (
        SELECT id FROM "ContentNode" WHERE id = ${root.id}::uuid
        UNION
        SELECT c.id FROM "ContentNode" c JOIN sub s ON c."parentId" = s.id
      )
      SELECT count(*) AS n FROM sub
    `;
    total += Number(n);
  }
  console.log(`Next purge (after deploy): ${roots.length} trashed item(s), ${total} row(s) including everything under them.`);
  for (const root of roots.slice(0, 40)) {
    console.log(`  ${root.deletedAt!.toISOString().slice(0, 10)}  ${root.contentType.padEnd(10)} ${root.title}`);
  }
  if (roots.length > 40) console.log(`  … and ${roots.length - 40} more`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
