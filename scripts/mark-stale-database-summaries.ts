/**
 * One-time: flag the database AI summaries that schema edits already left
 * stale, so the context sweep regenerates them.
 *
 * Why it is needed: until `computeSourceHash` hashed a database's schema,
 * every column edit marked the summary dirty and the sweep then cleared the
 * bit as "over-marked". Those summaries now sit with a CLEAR dirty bit, and
 * the sweep only visits dirty or uncovered nodes — so the code fix alone
 * never reaches them. This marks exactly the ones whose columns changed
 * after the summary was generated, through the same `markContextDirty` a
 * normal edit calls (ancestor folders included).
 *
 * Marking spends nothing. The REGENERATIONS it causes do — on the owner's
 * own key, gated by their auto-context mode — so the default is a dry run
 * that lists what would be marked.
 *
 *   DATABASE_URL=… npx tsx scripts/mark-stale-database-summaries.ts           # dry run
 *   DATABASE_URL=… npx tsx scripts/mark-stale-database-summaries.ts --apply   # mark them
 *
 * Pass DATABASE_URL alone; never source .env.local wholesale (it also holds
 * the production URL).
 */
import { prisma } from "@/lib/database/client";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";

const APPLY = process.argv.includes("--apply");
const CHUNK = 50; // markContextDirty bounds one call's ancestor chain at 400 nodes

function maskedHost(url: string | undefined): string {
  if (!url) return "(DATABASE_URL not set)";
  try {
    const u = new URL(url);
    return `${u.hostname}${u.port ? `:${u.port}` : ""}/${u.pathname.replace(/^\//, "")}`;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

async function main() {
  console.log(`Database: ${maskedHost(process.env.DATABASE_URL)}`);
  console.log(APPLY ? "Mode: APPLY — summaries will be marked dirty\n" : "Mode: dry run (pass --apply to mark)\n");

  const summaries = await prisma.agenticMetadata.findMany({
    where: {
      generatedAt: { not: null },
      contextDirty: false, // already-dirty ones are queued anyway
      node: { contentType: "data", deletedAt: null },
    },
    select: { nodeId: true, generatedAt: true, node: { select: { title: true } } },
  });

  const stale: Array<{ nodeId: string; title: string; generatedAt: Date; changed: number }> = [];
  for (const s of summaries) {
    const generatedAt = s.generatedAt!;
    const changed = await prisma.dataColumn.count({
      where: {
        tableId: s.nodeId,
        OR: [{ updatedAt: { gt: generatedAt } }, { deletedAt: { gt: generatedAt } }],
      },
    });
    if (changed > 0) stale.push({ nodeId: s.nodeId, title: s.node.title, generatedAt, changed });
  }

  console.log(`${summaries.length} database summar${summaries.length === 1 ? "y" : "ies"} checked; ${stale.length} predate a column change:`);
  for (const s of stale) {
    console.log(`  - ${s.title} (${s.nodeId}) — generated ${s.generatedAt.toISOString().slice(0, 10)}, ${s.changed} column${s.changed === 1 ? "" : "s"} changed since`);
  }

  if (!APPLY || stale.length === 0) {
    if (!APPLY && stale.length > 0) {
      console.log(`\nDry run: nothing written. Each marked summary regenerates on the next sweep (owner's key, auto-context mode permitting).`);
    }
    return;
  }

  for (let i = 0; i < stale.length; i += CHUNK) {
    await markContextDirty(stale.slice(i, i + CHUNK).map((s) => s.nodeId));
  }
  console.log(`\nMarked ${stale.length} summar${stale.length === 1 ? "y" : "ies"} dirty (with their ancestor folders).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
