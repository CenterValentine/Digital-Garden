/**
 * The rules and wording of the organizing WRITES (ORGANIZING-TOOLS-PLAN.md):
 * move / reorder, rename, trash, restore. PURE: no Prisma and no server imports,
 * so `pnpm organizing:check` runs every branch.
 */

/** One batch; a longer list is asked for again, never silently cut. */
export const MAX_ORGANIZE_ITEMS = 25;
/** `to` for the top level, `after` for the first place. */
export const TOP_LEVEL = "root";
export const FIRST_PLACE = "first";

/** One answer for "no such item", "in the trash" and "outside this token's reach". */
export const NOT_REACHABLE = "not found, in the trash, or outside this token's reach";

export interface ItemRefusal {
  id: string;
  title?: string;
  reason: string;
}

/** The ids of a batch, or why it can't run as asked. */
export function batchProblem(ids: readonly string[]): string | null {
  if (ids.length === 0) return "Name at least one item by id.";
  if (ids.length > MAX_ORGANIZE_ITEMS) return `At most ${MAX_ORGANIZE_ITEMS} items per call (${ids.length} given). Nothing changed; send them in batches.`;
  if (new Set(ids).size !== ids.length) return "The same item is listed twice. Nothing changed; name each item once.";
  return null;
}

/** Where an item sat before the move. `afterId` is the sibling just above it (null = it was first). */
export interface PreviousPlace {
  id: string;
  parentId: string | null;
  afterId: string | null;
  /** Its position among those siblings, so an undo replays them in order. */
  position: number;
}

export interface UndoMove {
  items: string[];
  to: string;
  after: string;
}

/**
 * The `garden_move_items` calls that put a batch back exactly where it was.
 * Replayed in the original order, each item's old neighbour is already home when
 * its turn comes, so neighbours that moved together collapse into one call.
 */
export function undoMoves(places: readonly PreviousPlace[]): UndoMove[] {
  const byParent = new Map<string | null, PreviousPlace[]>();
  for (const place of places) byParent.set(place.parentId, [...(byParent.get(place.parentId) ?? []), place]);
  const calls: UndoMove[] = [];
  for (const [parentId, group] of byParent) {
    let previous: string | null = null;
    let run: UndoMove | null = null;
    for (const place of [...group].sort((a, b) => a.position - b.position)) {
      if (run && place.afterId === previous) run.items.push(place.id);
      else {
        run = { items: [place.id], to: parentId ?? TOP_LEVEL, after: place.afterId ?? FIRST_PLACE };
        calls.push(run);
      }
      previous = place.id;
    }
  }
  return calls;
}

export function describeRefusals(refused: readonly ItemRefusal[]): string {
  return refused.map((r) => `- ${r.title ? `"${r.title}" (${r.id})` : r.id}: ${r.reason}`).join("\n");
}

export interface TrashTarget {
  id: string;
  title: string;
  type: string;
  /** Live items inside it, which go with it. */
  holds: number;
  /** Items attached to it (side chats, their outputs, ledgers), which also go. */
  attached: number;
  /** Published pages among all of those. */
  published: number;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One line a person decides on: built from what the garden read, never from the assistant's words. */
export function describeTrashTarget(t: TrashTarget): string {
  const facts = [
    t.type,
    ...(t.holds > 0 ? [`holds ${count(t.holds, "item")}`] : []),
    ...(t.attached > 0 ? [`${count(t.attached, "attached item")}`] : []),
    ...(t.published > 0 ? [`${count(t.published, "published page")}`] : []),
  ].join(", ");
  // The facts come first: a long title must never push "holds 40 items" off a capped line.
  return `[${facts}] ${t.title}`;
}

/** At most `max` lines, the last one saying how many are not shown. */
export function trashLines(targets: readonly TrashTarget[], max: number): string[] {
  const shown = targets.slice(0, targets.length > max ? max - 1 : max);
  const lines = shown.map(describeTrashTarget);
  if (targets.length > shown.length) lines.push(`…and ${targets.length - shown.length} more`);
  return lines;
}

/** The sentence on the approval page: how many the assistant named, and how many go in all. */
export function trashSummary(targets: readonly TrashTarget[]): string {
  const inside = targets.reduce((n, t) => n + t.holds + t.attached, 0);
  return `Move ${count(targets.length, "item")} to the trash${inside > 0 ? `, with the ${count(inside, "item")} inside or attached` : ""}`;
}
