import "server-only";

/**
 * The Live Demo checks on what Finder adds (LIVE-DEMOS-PLAN §14.4), called by
 * the sync create path (lib/domain/sync/create.ts) after the floor. Finds the
 * demo a Finder parent sits in — under the demo itself, or under the folder a
 * demo points at — then applies its `.dgignore` and the per-demo limits, and
 * says whether a new file should become an editable code item (D17).
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { notifyOwners } from "@/lib/infrastructure/email/owner-alerts";
import {
  DGIGNORE_NAME,
  MAX_DEMO_SYNC_BURST,
  MAX_DEMO_SYNC_BYTES,
  MAX_DEMO_SYNC_FILES,
  demoTextItemFor,
  parseDgIgnore,
  type DemoTextItem,
} from "../lib/sync-rules";
import { readDemoSettings, TOOLCHAIN_IGNORE_LINES } from "../lib/demo-settings";

const MAX_DEPTH = 64;
const LIMIT_ALERT_EVERY_MS = 60 * 60 * 1000;

export interface DemoSyncContext {
  demoId: string;
  demoTitle: string;
  /** Where the site's files live: the demo, or the folder it points at. */
  rootId: string;
  /** Folder names from the root down to the parent, for `.dgignore` paths. */
  relativeDir: string[];
  /** Toolchain mode: build output (dist/, build/, out/) stays on the Mac too. */
  toolchain: boolean;
}

/** The demo (if any) whose site contains `parentId`. */
export async function demoSyncContext(parentId: string): Promise<DemoSyncContext | null> {
  const chain = await prisma.$queryRaw<Array<{ id: string; title: string; contentType: string; depth: number }>>`
    WITH RECURSIVE up AS (
      SELECT id, "parentId", title, "contentType"::text AS "contentType", 0 AS depth
      FROM "ContentNode" WHERE id = ${parentId}::uuid
      UNION ALL
      SELECT n.id, n."parentId", n.title, n."contentType"::text, up.depth + 1
      FROM "ContentNode" n JOIN up ON n.id = up."parentId"
      WHERE up.depth < ${MAX_DEPTH}
    )
    SELECT id, title, "contentType", depth FROM up ORDER BY depth
  `;
  if (chain.length === 0) return null;
  const chainIds = chain.map((row) => row.id);
  const payloads = await prisma.demoPayload.findMany({
    where: { OR: [{ siteRootId: { in: chainIds } }, { contentId: { in: chainIds } }], content: { deletedAt: null } },
    select: { contentId: true, siteRootId: true, settings: true, content: { select: { title: true } } },
  });
  const toolchainOf = (demoId: string) => readDemoSettings(payloads.find((p) => p.contentId === demoId)?.settings).toolchain;
  for (const row of chain) {
    if (row.contentType === "demo") {
      return { demoId: row.id, demoTitle: row.title, rootId: row.id, relativeDir: relativeTo(chain, row.depth), toolchain: toolchainOf(row.id) };
    }
    const target = payloads.find((p) => p.siteRootId === row.id);
    if (target) {
      return {
        demoId: target.contentId,
        demoTitle: target.content.title,
        rootId: row.id,
        relativeDir: relativeTo(chain, row.depth),
        toolchain: readDemoSettings(target.settings).toolchain,
      };
    }
  }
  return null;
}

/** Titles strictly below the root, top-down. */
function relativeTo(chain: Array<{ title: string; depth: number }>, rootDepth: number): string[] {
  return chain
    .filter((row) => row.depth < rootDepth)
    .sort((a, b) => b.depth - a.depth)
    .map((row) => row.title);
}

export interface DemoSyncDecision {
  /** Set when the item must stay on the Mac; the reason is logged, Finder gets "excluded". */
  excluded?: string;
  /** Set when a new file should be stored as an editable text item. */
  textItem?: DemoTextItem;
}

async function readDgIgnore(rootId: string): Promise<string | null> {
  const node = await prisma.contentNode.findFirst({
    where: { parentId: rootId, title: DGIGNORE_NAME, deletedAt: null },
    select: { codePayload: { select: { code: true } } },
  });
  return node?.codePayload?.code ?? null;
}

/** The demo's ignore rules as Finder applies them: toolchain defaults + its own `.dgignore`. */
export async function demoIgnoreRules(rootId: string, toolchain: boolean) {
  const own = await readDgIgnore(rootId);
  return parseDgIgnore(toolchain ? `${TOOLCHAIN_IGNORE_LINES.join("\n")}\n${own ?? ""}` : own);
}

async function siteUsage(rootId: string): Promise<{ files: number; bytes: number; recent: number }> {
  const [row] = await prisma.$queryRaw<Array<{ files: bigint; bytes: bigint | null; recent: bigint }>>`
    WITH RECURSIVE sub AS (
      SELECT id, 0 AS depth FROM "ContentNode" WHERE id = ${rootId}::uuid
      UNION ALL
      SELECT c.id, sub.depth + 1 FROM "ContentNode" c JOIN sub ON c."parentId" = sub.id
      WHERE c."deletedAt" IS NULL AND sub.depth < ${MAX_DEPTH}
    )
    SELECT
      count(*) FILTER (WHERE n.id <> ${rootId}::uuid AND n."contentType" <> 'folder') AS files,
      COALESCE(sum(COALESCE(f."fileSize", 0) + COALESCE(length(c.code), 0) + COALESCE(length(h.html), 0)), 0) AS bytes,
      count(*) FILTER (WHERE n."createdAt" > now() - interval '1 minute') AS recent
    FROM sub
    JOIN "ContentNode" n ON n.id = sub.id
    LEFT JOIN "FilePayload" f ON f."contentId" = n.id
    LEFT JOIN "CodePayload" c ON c."contentId" = n.id
    LEFT JOIN "HtmlPayload" h ON h."contentId" = n.id
  `;
  return { files: Number(row?.files ?? 0), bytes: Number(row?.bytes ?? 0), recent: Number(row?.recent ?? 0) };
}

/** Email the owners about a limit, at most once an hour per demo (DemoEvent is the ledger). */
async function alertLimit(ctx: DemoSyncContext, reason: string): Promise<void> {
  const since = new Date(Date.now() - LIMIT_ALERT_EVERY_MS);
  const recent = await prisma.demoEvent.findFirst({
    where: { demoId: ctx.demoId, kind: "sync-limit", at: { gte: since } },
    select: { id: true },
  });
  await prisma.demoEvent.create({ data: { demoId: ctx.demoId, kind: "sync-limit", outcome: "limited", reason: reason.slice(0, 255) } });
  if (recent) return;
  await notifyOwners({
    kind: "demo_sync_limit",
    subject: `Finder sync held back files in "${ctx.demoTitle}"`,
    heading: "A Live Demo hit its Finder sync limit",
    paragraphs: [
      `New files from Finder in the Live Demo "${ctx.demoTitle}" are staying on the Mac: ${reason}.`,
      "This usually means a build or dependency folder is inside the demo. Add it to the demo's .dgignore, or move it out of the demo folder.",
    ],
  });
}

/** Decide what happens to one item Finder is adding under a demo. */
export async function demoSyncDecision(
  ctx: DemoSyncContext,
  name: string,
  isFolder: boolean,
  bytes: Uint8Array,
  /** The declared size, when the bytes arrive later (presigned uploads). */
  declaredSize?: number,
): Promise<DemoSyncDecision> {
  const size = declaredSize ?? bytes.length;
  const relativePath = [...ctx.relativeDir, name].join("/");
  if (name !== DGIGNORE_NAME) {
    const rules = await demoIgnoreRules(ctx.rootId, ctx.toolchain);
    if (rules.ignores(relativePath, isFolder)) return { excluded: `"${relativePath}" matches the demo's .dgignore` };
  }

  const usage = await siteUsage(ctx.rootId);
  let breach: string | null = null;
  if (!isFolder && usage.files >= MAX_DEMO_SYNC_FILES) breach = `the demo already has ${usage.files} files (limit ${MAX_DEMO_SYNC_FILES})`;
  else if (!isFolder && usage.bytes + size > MAX_DEMO_SYNC_BYTES) breach = `the demo would pass ${Math.round(MAX_DEMO_SYNC_BYTES / 1024 / 1024)} MB`;
  else if (usage.recent >= MAX_DEMO_SYNC_BURST) breach = `${usage.recent} items arrived in the last minute (limit ${MAX_DEMO_SYNC_BURST})`;
  if (breach) {
    logger.warn({ layer: "content", event: "demo_sync_limit", summary: breach, attrs: { demo_id: ctx.demoId, path: relativePath } });
    await alertLimit(ctx, breach).catch(() => undefined);
    return { excluded: breach };
  }

  const textItem = isFolder || declaredSize !== undefined ? null : demoTextItemFor(name, bytes);
  return textItem ? { textItem } : {};
}
