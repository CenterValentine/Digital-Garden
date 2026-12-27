import "server-only";

/**
 * The organizing WRITES (ORGANIZING-TOOLS-PLAN.md): judge a batch, then change it
 * through the ONE service each change already has — `moveContent`, `renameContent`,
 * `trashContent`, `restoreTrashItem` — so an assistant's move behaves like a drag in
 * the tree and a Finder move. No content row is written from this file.
 *
 * What it adds to those services:
 *   - REACH: a token's folders, for the item AND the destination.
 *   - ALL OR NOTHING AT JUDGEMENT: one refused item and nothing in the batch changes.
 *     A failure while writing is reported per item, from what the service returned.
 *   - LIVE DEMOS STAY OUT: their files can be public, and have their own tools and grant.
 *   - A WAY BACK: receipts carry the calls that undo them.
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";
import { canHoldContent, holdingTypesPhrase } from "@/lib/domain/content/containers";
import { invalidateCachedContent } from "@/lib/domain/content/content-cache";
import { findEnclosingDemo } from "@/lib/domain/content/demo-nesting.server";
import { isDescendantOrSelf, LAST_POSITION, moveContent } from "@/lib/domain/content/move-content";
import { renameContent, titleProblem } from "@/lib/domain/content/rename-content";
import { applyKeptSort, compareSiblings } from "@/lib/domain/content/sibling-order";
import { loadLevelRows, readKeptSort } from "@/lib/domain/content/sibling-slot";
import { trashContent } from "@/lib/domain/content/trash-content";
import { isUuid } from "@/lib/domain/content/uuid";
import { collectSubtree, listTrash, restoreTrashItem, TRASH_RETENTION_DAYS } from "@/lib/features/trash";
import {
  batchProblem,
  describeRefusals,
  FIRST_PLACE,
  NOT_REACHABLE,
  TOP_LEVEL,
  undoMoves,
  type ItemRefusal,
  type PreviousPlace,
  type TrashTarget,
} from "./organize-pure";

export interface OrganizeReach {
  /** Live content ids the caller may touch; null = the whole garden. */
  allowedIds: ReadonlySet<string> | null;
  /** The token's own roots: moving or trashing one would change what the token reaches. */
  rootIds: readonly string[];
}

export interface OrganizeResult {
  text: string;
  data: Record<string, unknown>;
  refused: boolean;
  /** How many items really changed (drives the user's notice). */
  changed: number;
}

const refusal = (text: string, data: Record<string, unknown> = {}): OrganizeResult => ({ text, data: { changed: 0, ...data }, refused: true, changed: 0 });

const IN_DEMO = "it belongs to a Live Demo, whose files can be public; use the garden_demo_* tools";
const IS_ROOT = "it is this token's own root folder; the user can change it in the app";

interface ItemRow {
  id: string;
  title: string;
  contentType: string;
  parentId: string | null;
  role: string;
}

async function loadItems(userId: string, ids: readonly string[], reach: OrganizeReach): Promise<Map<string, ItemRow>> {
  // A non-UUID in a uuid filter throws, so malformed ids never reach the query.
  const wanted = ids.filter((id) => isUuid(id) && (!reach.allowedIds || reach.allowedIds.has(id)));
  if (wanted.length === 0) return new Map();
  const rows = await prisma.contentNode.findMany({
    where: { id: { in: wanted }, ownerId: userId, deletedAt: null },
    select: { id: true, title: true, contentType: true, parentId: true, role: true },
  });
  return new Map(rows.map((r) => [r.id, r]));
}

/** The level's ids in the order the tree SHOWS them (a folder's kept sort included). */
async function shownOrder(userId: string, parentId: string | null): Promise<{ ids: string[]; sorted: boolean }> {
  return prisma.$transaction(async (tx) => {
    const kept = await readKeptSort(tx, userId, parentId);
    const rows = await loadLevelRows(tx, userId, parentId);
    const ordered = kept ? applyKeptSort(rows, kept) : [...rows].sort(compareSiblings);
    return { ids: ordered.map((r) => r.id), sorted: Boolean(kept) };
  });
}

/** The last item the tree shows at a level, leaving out the ones being placed; null when there is none. */
export async function lastSiblingId(userId: string, parentId: string | null, except: readonly string[]): Promise<string | null> {
  const { ids } = await shownOrder(userId, parentId);
  return ids.filter((id) => !except.includes(id)).at(-1) ?? null;
}

async function titlesOf(ids: Array<string | null>): Promise<(id: string | null) => string> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  const rows = wanted.length ? await prisma.contentNode.findMany({ where: { id: { in: wanted } }, select: { id: true, title: true } }) : [];
  const byId = new Map(rows.map((r) => [r.id, r.title]));
  return (id) => (id ? `"${byId.get(id) ?? "?"}"` : "the top level");
}

// ── Move and reorder ─────────────────────────────────────────────────────────

export interface MoveArgs {
  items: string[];
  to?: string;
  after?: string;
  mode?: "plan" | "apply";
}

export async function moveItems(userId: string, args: MoveArgs, reach: OrganizeReach): Promise<OrganizeResult> {
  const problem = batchProblem(args.items);
  if (problem) return refusal(problem);
  if (args.to === undefined && args.after === undefined) {
    return refusal('Say where: "to" (a folder id) moves the items there; "after" alone reorders them where they are.');
  }

  const rows = await loadItems(userId, args.items, reach);
  const refused: ItemRefusal[] = args.items.filter((id) => !rows.has(id)).map((id) => ({ id, reason: NOT_REACHABLE }));
  const items = args.items.flatMap((id) => rows.get(id) ?? []);

  // The destination. `to` left out = everything stays in the parent it shares.
  let dest: string | null;
  if (args.to === undefined) {
    const parents = new Set(items.map((i) => i.parentId));
    if (parents.size > 1) return refusal('These items are in different folders. Reorder one folder at a time, or pass "to" to bring them together.');
    dest = items[0]?.parentId ?? null;
  } else if (args.to === TOP_LEVEL) {
    if (reach.allowedIds) return refusal("This token reaches only some folders, so it can't move anything to the top level.");
    dest = null;
  } else {
    const target = (await loadItems(userId, [args.to], reach)).get(args.to);
    if (!target) return refusal(`The destination is ${NOT_REACHABLE}. Use garden_list_tree to find a folder the user already has.`);
    if (!canHoldContent({ contentType: target.contentType as never })) {
      return refusal(`"${target.title}" is a ${target.contentType}, which can't hold other items. The destination must be ${holdingTypesPhrase()}.`);
    }
    dest = target.id;
  }
  // Moving something INTO a demo can publish it to the web.
  if (await findEnclosingDemo(dest)) return refusal(`Nothing moved: the destination can't be used, because ${IN_DEMO}.`);

  for (const item of items) {
    const named = (reason: string) => refused.push({ id: item.id, title: item.title, reason });
    if (reach.rootIds.includes(item.id)) named(IS_ROOT);
    else if (item.role === "referenced") named("it is filed with the note or database that uses it; the user can move it in the app");
    else if (dest && (await isDescendantOrSelf(item.id, dest))) named("it can't go inside itself");
  }

  const destOrder = await shownOrder(userId, dest);
  if (args.after !== undefined && args.after !== FIRST_PLACE && (!destOrder.ids.includes(args.after) || args.items.includes(args.after))) {
    return refusal(`"after" must be an item already in the destination that isn't being moved, or "${FIRST_PLACE}". Nothing moved.`);
  }
  if (refused.length > 0) {
    return refusal(`Nothing moved: ${refused.length} of ${args.items.length} can't be moved.\n${describeRefusals(refused)}`, { refused });
  }

  const moving = args.after === undefined ? items.filter((i) => i.parentId !== dest) : items;
  const titleOf = await titlesOf([dest, ...items.map((i) => i.parentId)]);
  if (moving.length === 0) return { text: `Nothing to move: already in ${titleOf(dest)}.`, data: { changed: 0 }, refused: false, changed: 0 };

  const reorders = moving.some((i) => i.parentId === dest);
  const sortNote = !destOrder.sorted
    ? ""
    : reorders
      ? `\n${titleOf(dest)} keeps itself sorted; placing items by hand turns that sort off.`
      : `\n${titleOf(dest)} keeps itself sorted, so the items take their sorted places.`;
  const line = (i: ItemRow) => `- "${i.title}" (${i.contentType}): ${i.parentId === dest ? `reorder in ${titleOf(dest)}` : `${titleOf(i.parentId)} → ${titleOf(dest)}`}`;
  if (args.mode === "plan") {
    return {
      text: `Plan: nothing moved yet.\n${moving.map(line).join("\n")}${sortNote}\nShow this to the user; to do it, call again with the same arguments and mode "apply".`,
      data: { mode: "plan", changed: 0, to: dest ?? TOP_LEVEL, items: moving.map((i) => ({ id: i.id, title: i.title, from: i.parentId ?? TOP_LEVEL })) },
      refused: false,
      changed: 0,
    };
  }

  // Before-state, read before the first write.
  const places = new Map<string, PreviousPlace>();
  for (const parentId of new Set(moving.map((i) => i.parentId))) {
    const { ids } = parentId === dest ? destOrder : await shownOrder(userId, parentId);
    for (const item of moving.filter((i) => i.parentId === parentId)) {
      const position = ids.indexOf(item.id);
      places.set(item.id, { id: item.id, parentId, position, afterId: position > 0 ? ids[position - 1] : null });
    }
  }

  // They land in the order given: each after the one before it.
  let anchor: string | null | undefined = args.after === FIRST_PLACE ? null : args.after;
  let sortCleared = false;
  const done: ItemRow[] = [];
  const failed: ItemRefusal[] = [];
  for (const item of moving) {
    try {
      const outcome = await moveContent({ userId, contentId: item.id, targetParentId: args.to === undefined ? undefined : dest, afterId: anchor, index: LAST_POSITION });
      if (!outcome.moved) {
        failed.push({ id: item.id, title: item.title, reason: outcome.error?.message ?? "refused" });
        continue;
      }
      done.push(item);
      sortCleared ||= outcome.moved.sortCleared;
      if (anchor !== undefined) anchor = item.id;
      invalidateCachedContent(item.id);
    } catch (error) {
      logger.warn({ layer: "tree", event: "organize:move_failed", summary: `moving ${item.id} failed`, error });
      failed.push({ id: item.id, title: item.title, reason: "an internal error; read the folder to see where it is" });
    }
  }
  await markContextDirty([dest, ...done.map((i) => i.parentId)]);

  const undo = undoMoves(done.map((i) => places.get(i.id)!));
  const text = [
    failed.length === 0 ? `Moved ${done.length} item${done.length === 1 ? "" : "s"}.` : `PARTIAL: ${done.length} moved, ${failed.length} FAILED. Tell the user which.`,
    ...done.map(line),
    ...(failed.length > 0 ? ["Failed:", describeRefusals(failed)] : []),
    ...(sortCleared ? [`The automatic sort of ${titleOf(dest)} was turned off, because items were placed by hand. An undo restores the order, not that setting.`] : sortNote ? [sortNote.trim()] : []),
    ...(undo.length > 0 ? [`To undo, only if the user asks: garden_move_items with the user's request and, in order, ${undo.map((u) => JSON.stringify(u)).join(" then ")}`] : []),
  ].join("\n");
  const data = {
    mode: "apply",
    changed: done.length,
    to: dest ?? TOP_LEVEL,
    moved: done.map((i) => ({ id: i.id, title: i.title, from: i.parentId ?? TOP_LEVEL })),
    failed,
    sortCleared,
    undo,
  };
  return { text, data, refused: done.length === 0, changed: done.length };
}

// ── Rename ───────────────────────────────────────────────────────────────────

export async function renameItems(userId: string, renames: Array<{ id: string; title: string }>, reach: OrganizeReach): Promise<OrganizeResult> {
  const problem = batchProblem(renames.map((r) => r.id));
  if (problem) return refusal(problem);
  const rows = await loadItems(userId, renames.map((r) => r.id), reach);
  const refused: ItemRefusal[] = [];
  for (const r of renames) {
    const row = rows.get(r.id);
    const bad = titleProblem(r.title);
    if (!row) refused.push({ id: r.id, reason: NOT_REACHABLE });
    else if (bad) refused.push({ id: r.id, title: row.title, reason: bad });
    else if (await findEnclosingDemo(row.parentId)) refused.push({ id: r.id, title: row.title, reason: IN_DEMO });
  }
  if (refused.length > 0) return refusal(`Nothing renamed: ${refused.length} of ${renames.length} can't be.\n${describeRefusals(refused)}`, { refused });

  // Renaming a Drive-backed file in the web app also renames the Drive copy, with the
  // browser's session. There is none here, so the receipt says the copy keeps its name.
  const files = await prisma.filePayload.findMany({
    where: { contentId: { in: renames.map((r) => r.id) } },
    select: { contentId: true, storageMetadata: true },
  });
  const onDrive = new Set(
    files
      .filter((f) => !!(f.storageMetadata as { externalProviders?: { googleDrive?: { fileId?: string } } } | null)?.externalProviders?.googleDrive?.fileId)
      .map((f) => f.contentId)
  );

  const done: Array<{ id: string; from: string; to: string }> = [];
  const failed: ItemRefusal[] = [];
  let unchanged = 0;
  for (const r of renames) {
    const from = rows.get(r.id)!.title;
    try {
      const outcome = await renameContent({ userId, id: r.id, title: r.title.trim() });
      if (!outcome.renamed) failed.push({ id: r.id, title: from, reason: outcome.error?.message ?? "refused" });
      else if (!outcome.renamed.changed) unchanged += 1;
      else {
        done.push({ id: r.id, from, to: outcome.renamed.title });
        invalidateCachedContent(r.id);
      }
    } catch (error) {
      logger.warn({ layer: "content", event: "organize:rename_failed", summary: `renaming ${r.id} failed`, error });
      failed.push({ id: r.id, title: from, reason: "an internal error; read the item to see its title" });
    }
  }
  await markContextDirty(done.map((d) => d.id));
  const undo = done.map((d) => ({ id: d.id, title: d.from }));
  const text = [
    failed.length === 0 ? `Renamed ${done.length} item${done.length === 1 ? "" : "s"}.` : `PARTIAL: ${done.length} renamed, ${failed.length} FAILED. Tell the user which.`,
    ...done.map((d) => `- "${d.from}" → "${d.to}"${onDrive.has(d.id) ? " (its Google Drive copy keeps the old name)" : ""}`),
    ...(unchanged > 0 ? [`${unchanged} already had that title.`] : []),
    ...(failed.length > 0 ? ["Failed:", describeRefusals(failed)] : []),
  ].join("\n");
  return { text, data: { changed: done.length, unchanged, renamed: done, failed, undo }, refused: done.length === 0 && failed.length > 0, changed: done.length };
}

// ── Trash ────────────────────────────────────────────────────────────────────

export interface TrashPlan {
  refusal?: OrganizeResult;
  targets: TrashTarget[];
  /** Every id that would go. What an approval is bound to: one more item is a different request. */
  coveredIds: string[];
}

/** What trashing these items would take with it. Writes nothing. */
export async function planTrash(userId: string, ids: string[], reach: OrganizeReach): Promise<TrashPlan> {
  const none = (r: OrganizeResult): TrashPlan => ({ refusal: r, targets: [], coveredIds: [] });
  const problem = batchProblem(ids);
  if (problem) return none(refusal(problem));
  const rows = await loadItems(userId, ids, reach);
  const refused: ItemRefusal[] = [];
  const covered = new Set<string>();
  const targets: TrashTarget[] = [];
  const subtrees = new Map<string, Set<string>>();
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) {
      refused.push({ id, reason: NOT_REACHABLE });
      continue;
    }
    const subtree = (await collectSubtree(id)).filter((n) => n.deletedAt === null && n.ownerId === userId);
    const inside = new Set(subtree.map((n) => n.id));
    const named = (reason: string) => refused.push({ id, title: row.title, reason });
    if (reach.rootIds.some((root) => inside.has(root))) named("it is, or holds, this token's own root folder; the user can trash it in the app");
    else if (row.contentType === "chat") named("chats are read-only here; the user can delete it in the app");
    else if (row.role === "referenced") named("it is used by a note or database; the user can remove it there");
    else if (subtree.some((n) => n.contentType === "demo") || (await findEnclosingDemo(row.parentId))) named(IN_DEMO);
    const owned = await prisma.contentNode.findMany({
      where: { ownedByNoteId: id, ownerId: userId, deletedAt: null, id: { notIn: [...inside] } },
      select: { id: true },
    });
    const all = [...inside, ...owned.map((o) => o.id)];
    const published = await prisma.publicItem.count({ where: { contentNodeId: { in: all }, state: "published", deletedAt: null } });
    for (const each of all) covered.add(each);
    subtrees.set(id, inside);
    targets.push({ id, title: row.title, type: row.contentType, holds: inside.size - 1, attached: owned.length, published });
  }
  if (refused.length > 0) {
    return none(refusal(`Nothing was moved to the trash: ${refused.length} of ${ids.length} can't be.\n${describeRefusals(refused)}`, { refused }));
  }
  // An item inside another listed one goes with it; trashing it apart would split them on restore.
  const roots = targets.filter((t) => ![...subtrees].some(([other, inside]) => other !== t.id && inside.has(t.id)));
  return { targets: roots, coveredIds: [...covered] };
}

/** Trash a judged plan. The caller has the user's yes. */
export async function applyTrash(userId: string, plan: TrashPlan): Promise<OrganizeResult> {
  const done: TrashTarget[] = [];
  const failed: ItemRefusal[] = [];
  const parents: Array<string | null> = [];
  for (const target of plan.targets) {
    try {
      const outcome = await trashContent({ userId, id: target.id });
      if (!outcome.trashed) failed.push({ id: target.id, title: target.title, reason: outcome.error?.message ?? "refused" });
      else {
        done.push(target);
        parents.push(outcome.trashed.parentId);
      }
    } catch (error) {
      logger.warn({ layer: "content", event: "organize:trash_failed", summary: `trashing ${target.id} failed`, error });
      failed.push({ id: target.id, title: target.title, reason: "an internal error; garden_restore_items with no ids shows what is in the trash" });
    }
  }
  await markContextDirty(parents);
  const text = [
    failed.length === 0 ? `Moved ${done.length} item${done.length === 1 ? "" : "s"} to the trash.` : `PARTIAL: ${done.length} trashed, ${failed.length} FAILED. Tell the user which.`,
    ...done.map((t) => `- "${t.title}" (${t.type}${t.holds > 0 ? `, with the ${t.holds} inside` : ""})`),
    ...(failed.length > 0 ? ["Failed:", describeRefusals(failed)] : []),
    ...(done.length > 0 ? [`Kept for ${TRASH_RETENTION_DAYS} days. To undo, only if the user asks: garden_restore_items with these ids.`] : []),
  ].join("\n");
  return { text, data: { changed: done.length, trashed: done, failed, keptDays: TRASH_RETENTION_DAYS }, refused: done.length === 0, changed: done.length };
}

// ── Restore ──────────────────────────────────────────────────────────────────

/** Ids under the token's roots, trashed ones included (`allowedIds` holds only live ones). */
async function reachWithTrash(reach: OrganizeReach): Promise<ReadonlySet<string> | null> {
  if (!reach.allowedIds) return null;
  const out = new Set<string>();
  for (const root of reach.rootIds) for (const row of await collectSubtree(root)) out.add(row.id);
  return out;
}

/** With ids: restore them. Without: list what is in the trash, a page at a time. */
export async function restoreItems(userId: string, args: { items?: string[]; offset?: number }, reach: OrganizeReach): Promise<OrganizeResult> {
  const allowed = await reachWithTrash(reach);
  if (!args.items || args.items.length === 0) {
    const all = (await listTrash(userId)).filter((t) => t.kind === "content" && t.contentType !== "chat" && (!allowed || allowed.has(t.id)));
    const from = Math.max(0, Math.floor(args.offset ?? 0));
    const page = all.slice(from, from + MAX_LISTED);
    const next = from + page.length < all.length ? from + page.length : null;
    const text = page.length === 0
      ? `Nothing to show: ${all.length} item${all.length === 1 ? "" : "s"} in the trash${from > 0 ? `, and offset ${from} is past the end` : ""}.`
      : `In the trash, newest first: showing ${from + 1}–${from + page.length} of ${all.length}.\n${page
          .map((t) => `- "${t.title ?? "Untitled"}" (${t.contentType}${t.containedCount ? `, holds ${t.containedCount}` : ""}) · ${t.daysLeft}d left · id: ${t.id}`)
          .join("\n")}${next === null ? "" : `\nRead on with offset ${next}.`}`;
    return { text, data: { changed: 0, total: all.length, nextOffset: next, items: page.map(({ id, title, contentType, daysLeft, containedCount }) => ({ id, title, type: contentType, daysLeft, holds: containedCount ?? 0 })) }, refused: false, changed: 0 };
  }

  const problem = batchProblem(args.items);
  if (problem) return refusal(problem);
  const wanted = args.items.filter((id) => isUuid(id) && (!allowed || allowed.has(id)));
  const rows = await prisma.contentNode.findMany({
    where: { id: { in: wanted }, ownerId: userId, deletedAt: { not: null } },
    select: { id: true, title: true, contentType: true, parentId: true, deletedAt: true, parent: { select: { title: true, deletedAt: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const refused: ItemRefusal[] = [];
  for (const id of args.items) {
    const row = byId.get(id);
    if (!row) refused.push({ id, reason: "not in the trash, or outside this token's reach" });
    else if (row.contentType === "chat") refused.push({ id, title: row.title, reason: "chats are restored in the app" });
    // Restored into a trashed folder it would be live but nowhere in the tree.
    else if (row.parent?.deletedAt) refused.push({ id, title: row.title, reason: `its folder "${row.parent.title}" (${row.parentId}) is in the trash too; restore that first` });
    else if ((await findEnclosingDemo(row.parentId)) || (await collectSubtree(id)).some((n) => n.contentType === "demo")) refused.push({ id, title: row.title, reason: IN_DEMO });
  }
  if (refused.length > 0) return refusal(`Nothing restored: ${refused.length} of ${args.items.length} can't be.\n${describeRefusals(refused)}`, { refused });

  const done: typeof rows = [];
  const failed: ItemRefusal[] = [];
  for (const id of args.items) {
    const row = byId.get(id)!;
    try {
      if (await restoreTrashItem(userId, "content", id)) done.push(row);
      else failed.push({ id, title: row.title, reason: "it was no longer in the trash" });
    } catch (error) {
      logger.warn({ layer: "content", event: "organize:restore_failed", summary: `restoring ${id} failed`, error });
      failed.push({ id, title: row.title, reason: "an internal error" });
    }
  }
  await markContextDirty(done.map((r) => r.parentId));
  // Restore brings back what was INSIDE an item. What was attached to it stays in the
  // trash as its own entry, so say so instead of letting "restored" imply it.
  const leftovers = done.length
    ? await prisma.contentNode.findMany({
        where: { ownerId: userId, contentType: { not: "chat" }, OR: done.map((r) => ({ ownedByNoteId: r.id, deletedAt: r.deletedAt })) },
        select: { id: true, title: true },
      })
    : [];
  const titleOf = await titlesOf(done.map((r) => r.parentId));
  const text = [
    failed.length === 0 ? `Restored ${done.length} item${done.length === 1 ? "" : "s"}.` : `PARTIAL: ${done.length} restored, ${failed.length} FAILED. Tell the user which.`,
    ...done.map((r) => `- "${r.title}" → ${titleOf(r.parentId)}`),
    ...(leftovers.length > 0 ? [`Still in the trash, though trashed with them: ${leftovers.map((l) => `"${l.title}" (${l.id})`).join(", ")}. Restore those too if the user wants them.`] : []),
    ...(failed.length > 0 ? ["Failed:", describeRefusals(failed)] : []),
  ].join("\n");
  return {
    text,
    data: { changed: done.length, restored: done.map((r) => ({ id: r.id, title: r.title, to: r.parentId ?? TOP_LEVEL })), stillInTrash: leftovers, failed },
    refused: done.length === 0,
    changed: done.length,
  };
}

/** One page of the trash. */
const MAX_LISTED = 25;
