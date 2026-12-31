/**
 * Client-side content move helpers.
 *
 * Reuses the existing endpoints (no new APIs):
 *   - folder search → `GET /api/content/search?type=folder`
 *   - move          → `POST /api/content/content/move` (single-item; we loop)
 *
 * Client-safe: plain `fetch`, no Prisma imports.
 */

export interface FolderSearchResult {
  id: string;
  title: string;
  /** Up to two nearest ancestor titles, nearest-last. */
  parentPath: string[];
}

interface SearchItem {
  id: string;
  title: string;
  contentType: string;
  /** Full ancestor breadcrumb joined by " / " (ancestors only, excludes self). */
  path?: string;
}

/**
 * Search folders by title. Empty query returns the most-recently-updated
 * folders (the search route's default ordering) — handy for seeding the
 * picker. `excludeIds` filters out invalid targets (self / current parent);
 * true cycle prevention is enforced server-side by the move route.
 */
export async function searchFolders(
  query: string,
  excludeIds: string[] = [],
): Promise<FolderSearchResult[]> {
  const params = new URLSearchParams({ type: "folder", limit: "20" });
  if (query.trim()) params.set("search", query.trim());

  const res = await fetch(`/api/content/search?${params.toString()}`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error("Folder search failed");
  const body = await res.json();
  const items: SearchItem[] = body?.data?.items ?? [];

  const exclude = new Set(excludeIds);
  return items
    .filter((it) => it.contentType === "folder" && !exclude.has(it.id))
    .map((it) => ({
      id: it.id,
      title: it.title,
      parentPath: (it.path ? it.path.split(" / ") : []).slice(-2),
    }));
}

/**
 * Where one moved item came from, as the move route reported it: the parent
 * it left (`null` = root) and the sibling it sat after there (`null` =
 * first). Sending the same item back with these two values is its undo.
 */
export interface MoveUndoEntry {
  id: string;
  previousParentId: string | null;
  previousAfterId: string | null;
}

export interface MoveResult {
  moved: string[];
  failed: { id: string; message: string }[];
  /** One entry per moved item, in the order the moves were made. */
  undo: MoveUndoEntry[];
}

interface MoveOneOutcome {
  undo?: MoveUndoEntry;
  error?: string;
}

/** One call to the move route. Flat result: tsconfig is not strict. */
async function moveOne(
  contentId: string,
  targetParentId: string | null,
  afterId: string | null,
): Promise<MoveOneOutcome> {
  try {
    const res = await fetch("/api/content/content/move", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentId, targetParentId, afterId }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success) {
      return { error: body?.error?.message ?? `Move failed (${res.status})` };
    }
    return {
      undo: {
        id: contentId,
        previousParentId: body.data?.previousParentId ?? null,
        previousAfterId: body.data?.previousAfterId ?? null,
      },
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Network error" };
  }
}

/**
 * Move a group of nodes into one parent, each placed after the one before
 * it — the first after `firstAfterId` (`null` = the top of the list).
 */
export async function moveNodesAfter(
  ids: string[],
  targetParentId: string | null,
  firstAfterId: string | null,
): Promise<MoveResult> {
  const moved: string[] = [];
  const failed: { id: string; message: string }[] = [];
  const undo: MoveUndoEntry[] = [];

  let afterId = firstAfterId;
  for (const id of ids) {
    const outcome = await moveOne(id, targetParentId, afterId);
    if (outcome.undo) {
      moved.push(id);
      undo.push(outcome.undo);
      afterId = id;
    } else {
      failed.push({ id, message: outcome.error ?? "Move failed" });
    }
  }

  return { moved, failed, undo };
}

/**
 * Move one or more nodes into a target folder. The move endpoint handles a
 * single item per call, so we issue one request per id and aggregate the
 * outcome. The group lands at the top of the folder in the order given: the
 * first first, each next one after the one before. Every move used to go to
 * the top on its own (no position = index 0), which reversed the group.
 */
export function moveNodesToFolder(
  ids: string[],
  targetParentId: string,
): Promise<MoveResult> {
  return moveNodesAfter(ids, targetParentId, null);
}

/**
 * Put moved items back where they came from. Returns how many went back.
 *
 * Each entry's `previousAfterId` was read at the moment of ITS move, after
 * the earlier moves in the group had already happened.
 */
export async function undoMoves(entries: MoveUndoEntry[]): Promise<number> {
  // Last move first, like a stack: undoing each move returns the folders to
  // exactly the state the next-earlier move recorded its anchor in. Forward
  // order breaks a group — [P, A, B, Q] with A and B moved out records both
  // as "after P", and putting A back first yields [P, B, A, Q].
  // One failure (its old folder deleted meanwhile, say) doesn't stop the
  // rest; the caller reports the partial count.
  let restored = 0;
  for (const entry of [...entries].reverse()) {
    const outcome = await moveOne(entry.id, entry.previousParentId, entry.previousAfterId);
    if (outcome.undo) restored++;
  }
  return restored;
}
