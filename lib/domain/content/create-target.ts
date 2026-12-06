import type { KeptSort } from "./sibling-order";
import { holdsContent } from "./charter-container";

/**
 * Where does a "+" create land? One rule for every create path.
 *
 * Tree space vs. server space: in a view-scoped tree (workspace / workbench
 * view) the view root's own row is hidden and its children are the top level.
 * Tree-space `null` therefore means "top of the tree being looked at", and
 * every server write must remap it to the view root (`toServerParent`) —
 * otherwise the item lands at the vault root, invisibly outside the view.
 *
 * Rule (tree space):
 *   1. An explicit target (a folder's own Add menu) wins. A shortcut target
 *      resolves to the shortcut's parent (nothing is stored under a
 *      shortcut); a target that holds no content makes the new item its
 *      sibling.
 *   2. Otherwise the single tree selection: something that holds content →
 *      inside it; anything else → beside it (its parent).
 *
 * "Holds content" = a folder or any note (containers.ts; owner D1,
 * 2026-12-02: "+ New" with a note selected lands inside the note).
 *   3. Otherwise — nothing selected, a stale/virtual selection, or a parent
 *      that no longer exists in the tree (orphan of a trashed folder) — the
 *      top of the current tree. Never a dangling id, never "nothing".
 */

export interface CreateTargetNode {
  id: string;
  contentType: string;
  parentId: string | null;
  /** NotePayload.metadata (unused by the holding rule since 2026-12-02). */
  note?: unknown;
}

export interface ResolveCreateParentInput {
  explicitParentId: string | null | undefined;
  selectedIds: readonly string[];
  findNode: (id: string) => CreateTargetNode | null;
  /** Folder the tree is scoped to (null = whole tree). */
  viewRootId: string | null;
}

/** People mounts use virtual parents the create path understands as-is. */
function isVirtualParent(id: string): boolean {
  return id.startsWith("peopleGroup:") || id.startsWith("person:") || id.startsWith("temp-");
}

/** Normalize a candidate parent id into tree space (null = top level). */
function toTreeSpace(
  parentId: string | null,
  input: ResolveCreateParentInput
): string | null {
  if (!parentId || parentId === input.viewRootId) return null;
  if (isVirtualParent(parentId)) return parentId;
  const node = input.findNode(parentId);
  if (!node) return null; // orphaned parent (trashed folder) or outside the view
  if (holdsContent(node)) return node.id;
  // Shortcuts and leaf items can't hold children: become a sibling.
  return toTreeSpace(node.parentId, input);
}

export function resolveCreateParent(input: ResolveCreateParentInput): string | null {
  if (input.explicitParentId) return toTreeSpace(input.explicitParentId, input);
  if (input.selectedIds.length !== 1) return null;
  const selectedId = input.selectedIds[0];
  if (isVirtualParent(selectedId)) return null;
  const node = input.findNode(selectedId);
  if (!node) return null;
  return holdsContent(node) ? node.id : toTreeSpace(node.parentId, input);
}

/**
 * WHERE among its siblings a "+" create lands: right after the item it was
 * made "beside" (owner, 2026-12-02: select an image, "+ New" → the new item
 * appears next to the image, not at the top of its folder).
 *
 * The anchor is the candidate — the row a context-menu Add was opened on, or
 * else the single selection — when that row can't hold content and so sent
 * the create to its parent. Anything else (a folder or note that takes the
 * create inside, no selection, a virtual or stale row, a row in another list)
 * has no anchor: the new item goes first, as before.
 *
 * `resolvedParentId` is the tree-space parent `resolveCreateParent` chose.
 */
export function resolveCreateAnchor(input: {
  candidateId: string | null | undefined;
  resolvedParentId: string | null;
  findNode: (id: string) => CreateTargetNode | null;
  viewRootId: string | null;
}): string | null {
  const { candidateId, resolvedParentId, findNode, viewRootId } = input;
  if (!candidateId || isVirtualParent(candidateId)) return null;
  if (resolvedParentId && isVirtualParent(resolvedParentId)) return null;
  const node = findNode(candidateId);
  if (!node || holdsContent(node)) return null;
  // The anchor must sit in the list the create lands in (tree space: the
  // view root's children are the top level).
  const nodeParent = !node.parentId || node.parentId === viewRootId ? null : node.parentId;
  return nodeParent === resolvedParentId ? node.id : null;
}

/** Tree-space parent → the parentId a server write should use. */
export function toServerParent(treeParentId: string | null, viewRootId: string | null): string | null {
  if (treeParentId && (treeParentId.startsWith("peopleGroup:") || treeParentId.startsWith("person:"))) {
    return treeParentId;
  }
  return treeParentId ?? viewRootId;
}

// ── Shared resolver for surfaces outside the tree (extensions) ─────────────

type ServerParentResolver = (explicitParentId: string | null) => string | null;

let activeResolver: ServerParentResolver | null = null;

/** The file tree registers its live resolver (tree data + view scope). */
export function registerCreateTargetResolver(resolver: ServerParentResolver | null): void {
  activeResolver = resolver;
}

/**
 * Server-space parent for a "+" action raised outside the tree component
 * (e.g. the reader's bookshelf). Falls back to the explicit id / root when
 * the tree isn't mounted.
 */
export function resolveServerCreateParent(explicitParentId: string | null): string | null {
  return activeResolver ? activeResolver(explicitParentId) : explicitParentId;
}

/** Content types from a server id up to the root, read from the live tree. */
type CreateAncestryResolver = (serverParentId: string) => string[];

let ancestryResolver: CreateAncestryResolver | null = null;

/** The file tree registers this beside its create-target resolver. */
export function registerCreateAncestryResolver(resolver: CreateAncestryResolver | null): void {
  ancestryResolver = resolver;
}

/**
 * Would a "+" here create inside a Live Demo (the demo itself or anything
 * under it)? "+ New" hides what doesn't belong in a demo (demo-nesting.ts).
 * Unknown (tree not mounted, id not in the tree) → false: the server's own
 * rule still refuses a demo inside a demo.
 */
export function isCreateTargetInsideDemo(explicitParentId: string | null): boolean {
  const serverParent = resolveServerCreateParent(explicitParentId);
  if (!serverParent || !ancestryResolver) return false;
  return ancestryResolver(serverParent).includes("demo");
}

// ── What the header's "+" and sort act on ──────────────────────────────────

/**
 * The tree's current target: the folder a "+" adds to and the sort menu
 * reorders — `resolveCreateParent` with no explicit parent (a selected
 * folder, else the selected item's folder, else the top of the tree). The
 * tree publishes it (state/tree-target-store.ts) whenever the selection or
 * the tree changes, so the header can name it and show its sort.
 */
export interface TreeLevelTarget {
  /**
   * A folder's items (written to the folder), or a SHORTCUT's view of its
   * folder (a view-only sort kept in user settings; never touches the folder).
   */
  kind: "folder" | "shortcut";
  /** For `kind: "shortcut"`, the shortcut's id. */
  shortcutId?: string;
  /** Server-space parent id (null = the vault's top level). */
  serverParentId: string | null;
  /** How to name it to the user: `“Career Pathways”`, or "the top level". */
  label: string;
  /** Whether it can be sorted (people groups and pending rows can't). */
  sortable: boolean;
  /** Whether it can REMEMBER a sort — a folder can; the vault's top level can't. */
  remembers: boolean;
  /** The sort it keeps, if any. */
  kept: KeptSort | null;
  /** The level's rows as they stand, for previewing a one-time Name sort. */
  rows: Array<{
    id: string;
    title: string;
    displayOrder: number;
    folderLike: boolean;
    nested: boolean;
  }>;
}
