/**
 * One-time (owner D3a, 2026-12-02): give every folder that showed a VIEW icon
 * (gallery, kanban, dashboard, canvas) that same icon as its own custom icon,
 * because the view no longer picks a folder's icon (FileNode.tsx). Without
 * this, every such folder would turn into a plain folder the day the change
 * ships.
 *
 * Only folders with NO custom icon are touched; a folder whose view is list
 * (the plain folder glyph) needs nothing. Idempotent.
 *
 *   DATABASE_URL=… npx tsx scripts/backfill-folder-view-icons.ts           # dry run
 *   DATABASE_URL=… npx tsx scripts/backfill-folder-view-icons.ts --apply   # write
 *
 * Pass DATABASE_URL alone; never source .env.local wholesale (it also holds
 * the production URL).
 */
import { prisma } from "@/lib/database/client";
import { LEGACY_VIEW_ICONS } from "@/lib/domain/content/document-icons";

const APPLY = process.argv.includes("--apply");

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
  console.log(APPLY ? "Mode: APPLY\n" : "Mode: dry run (pass --apply to write)\n");

  const folders = await prisma.contentNode.findMany({
    where: {
      contentType: "folder",
      deletedAt: null,
      customIcon: null,
      folderPayload: { viewMode: { in: Object.keys(LEGACY_VIEW_ICONS) as never[] } },
    },
    select: { id: true, title: true, folderPayload: { select: { viewMode: true } } },
  });

  let written = 0;
  for (const folder of folders) {
    const icon = LEGACY_VIEW_ICONS[String(folder.folderPayload?.viewMode)];
    if (!icon) continue;
    console.log(`  ${String(folder.folderPayload?.viewMode).padEnd(10)} → ${icon.padEnd(24)} ${folder.title}`);
    if (APPLY) {
      await prisma.contentNode.update({ where: { id: folder.id }, data: { customIcon: icon } });
      written += 1;
    }
  }
  console.log(`\n${APPLY ? "Wrote" : "Would write"} ${APPLY ? written : folders.length} folder icon(s).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
