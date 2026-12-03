/**
 * "Holds:" — what a note holds, for every AI read of that note.
 *
 * Every note can hold content (lib/domain/content/containers.ts, 2026-12-02).
 * A note's AI context summarizes its BODY; without this, an agent reading a
 * note that holds twelve items would never learn they exist. That's the
 * "AI context isn't doing its job" case the owner named.
 *
 * Deterministic and live (owner D5): the same child index the folder capsule
 * uses (capsule.ts `assembleChildRows`) — titles, types and ids read live from
 * the tree, one-liners from the cached context rows. It costs no model call
 * and can't go stale: adding or removing a child is reflected on the next read.
 *
 * Call it at every AI seam that reads a note (chat: active and mentioned
 * notes; the read tool; MCP garden_read), next to `describeLinkedColumns`.
 * `pnpm containers:check` pins the seam list.
 *
 * SERVER-ONLY (Prisma).
 */

import { ContextMode } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { assembleChildRows } from "./capsule";
import { resolveContextMode } from "./mode-resolve";

/** Enough to orient an agent; the rest is one `list`/`read` away. */
const MAX_LISTED = 40;

/**
 * The "Holds:" block for `noteId`, or "" when it holds nothing visible (or
 * the note is opted out of AI context, in which case nothing is said).
 */
export async function describeHeldContent(userId: string, noteId: string): Promise<string> {
  const note = await prisma.contentNode.findFirst({
    where: { id: noteId, ownerId: userId, deletedAt: null },
    select: { id: true, _count: { select: { children: { where: { deletedAt: null } } } } },
  });
  if (!note || note._count.children === 0) return "";

  const mode = await resolveContextMode(noteId);
  if (mode === ContextMode.OPT_OUT) return "";

  const rows = await assembleChildRows(noteId, mode);
  if (rows.length === 0) return "";

  const lines = rows.slice(0, MAX_LISTED).map((row) =>
    [
      `- [${row.contentType}] "${row.title}"`,
      row.oneLiner ? `— ${row.oneLiner}` : "",
      `(id: ${row.id})`,
    ]
      .filter(Boolean)
      .join(" "),
  );
  if (rows.length > MAX_LISTED) lines.push(`- …and ${rows.length - MAX_LISTED} more`);

  return [
    `Holds (${rows.length} item${rows.length === 1 ? "" : "s"} nested under this note — it holds content the way a folder does; read one by id):`,
    ...lines,
  ].join("\n");
}
