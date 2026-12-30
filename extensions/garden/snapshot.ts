/** Turns the file tree into the one shape every garden concept receives. */

import type { GardenBranch, GardenSnapshot } from "./types";

interface TreeRow {
  id: string;
  title: string;
  contentType: string;
  treeNodeKind?: string;
  createdAt: string;
  updatedAt: string;
  children?: TreeRow[];
}

/** Shortcuts point at something already in the tree; people rows aren't content. */
const isPlantable = (row: TreeRow) =>
  (row.treeNodeKind ?? "content") === "content" && row.contentType !== "shortcut";

/**
 * Oldest first, whatever order the file tree is sorted in: a plant places things by
 * position in the list, so only an append leaves the others where they were.
 */
const byAge = (rows: TreeRow[]) =>
  [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

function toBranch(row: TreeRow): GardenBranch {
  const branch: GardenBranch = { id: row.id, title: row.title, branches: [], leaves: [] };
  for (const child of byAge((row.children ?? []).filter(isPlantable))) {
    if (child.contentType === "folder") {
      branch.branches.push(toBranch(child));
    } else {
      branch.leaves.push({ id: child.id, title: child.title, updatedAt: child.updatedAt });
      // Items nested under a note hang on the same branch.
      const nested = toBranch(child);
      branch.leaves.push(...nested.leaves);
      branch.branches.push(...nested.branches);
    }
  }
  return branch;
}

export async function fetchGardenSnapshot(signal?: AbortSignal): Promise<GardenSnapshot> {
  const res = await fetch("/api/content/content/tree", { credentials: "include", signal });
  const json = (await res.json()) as { success?: boolean; data?: { tree?: TreeRow[] } };
  if (!res.ok || !json.success || !json.data?.tree) throw new Error("Couldn't load your folders");
  return {
    plants: byAge(json.data.tree.filter((r) => isPlantable(r) && r.contentType === "folder")).map(toBranch),
  };
}
