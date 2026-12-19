/**
 * What an AI may know about the user's workspaces (owner ask, 2026-12-17).
 *
 * Related content belongs in one workspace, and an AI that opens things for the
 * user can only keep it together if it can see which workspaces exist and what
 * each is FOR. So a workspace's description (the one the user writes in
 * Workspace settings, shown on hover) is readable by AI, and a workspace can be
 * hidden: under Workspace settings → View, "Hide from AI" leaves it out of every
 * AI listing, description included.
 *
 * ONE predicate decides, here, and `pnpm workspace:ai:check` pins every place
 * that lists workspaces for an AI. Same shape as the private-content rule: a
 * single strip point called at each seam, never a copy of the rule.
 *
 *   - Workbenches carry no settings of their own (they mirror a folder), so they
 *     inherit their parent's choice: hide a workspace and its benches go too.
 *   - HIDING IS ABOUT THE WORKSPACE, NOT ITS CONTENT. The notes a hidden
 *     workspace holds stay readable through search like any others; keeping a
 *     note from an AI is what private (commented-out) content is for. The
 *     setting's own text says so.
 *   - Default is visible: absent or malformed means "not hidden".
 *
 * Pure (no Prisma), so the gate, the settings dialog and the server share it.
 */

/** `settings.hiddenFromAi` on a top-level workspace row. */
export const HIDDEN_FROM_AI_KEY = "hiddenFromAi";
/** `settings.workspaceDescription`: the text shown on hover, and read by AI. */
export const WORKSPACE_DESCRIPTION_KEY = "workspaceDescription";
/**
 * An AI's edit of the description keeps what it replaced and marks itself, so
 * Workspace settings can say "edited by AI" and offer the old text back. A hand
 * edit by the user clears both (the description is theirs again).
 */
export const DESCRIPTION_PREVIOUS_KEY = "workspaceDescriptionPrevious";
export const DESCRIPTION_EDITED_BY_AI_KEY = "workspaceDescriptionEditedByAi";

/** The text an AI's last edit replaced, when that edit is still the current one. Null otherwise. */
export function readAiDescriptionEdit(settings: Record<string, unknown> | null | undefined): { previous: string } | null {
  if (settings?.[DESCRIPTION_EDITED_BY_AI_KEY] !== true) return null;
  const previous = settings?.[DESCRIPTION_PREVIOUS_KEY];
  return { previous: typeof previous === "string" ? previous : "" };
}

/** An AI listing carries at most this much of a description (principle: AI context is the user's money). */
export const AI_DESCRIPTION_MAX_CHARS = 400;

type Settings = Record<string, unknown> | null | undefined;

export function isHiddenFromAi(settings: Settings): boolean {
  return settings?.[HIDDEN_FROM_AI_KEY] === true;
}

/** The trimmed description, or null when there is none. */
export function readWorkspaceDescription(settings: Settings): string | null {
  const value = settings?.[WORKSPACE_DESCRIPTION_KEY];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** What an AI listing says, capped. */
export function aiDescription(settings: Settings): string | null {
  const text = readWorkspaceDescription(settings);
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ");
  return flat.length > AI_DESCRIPTION_MAX_CHARS ? `${flat.slice(0, AI_DESCRIPTION_MAX_CHARS - 1)}…` : flat;
}

export interface WorkspaceRow {
  id: string;
  name: string;
  isMain: boolean;
  parentWorkspaceId: string | null;
  viewRootContentId: string | null;
  settings: Settings;
}

export interface AiBench {
  id: string;
  name: string;
  /** The folder this workbench mirrors. */
  folderId: string | null;
}

export interface AiWorkspace {
  id: string;
  name: string;
  main: boolean;
  description: string | null;
  /** The folder this workspace scopes the file tree to, when it is a view. */
  viewRootId: string | null;
  benches: AiBench[];
}

/**
 * THE strip point. Top-level workspaces the user has not hidden, each with its
 * benches; a bench whose parent is hidden (or absent from `rows`) is dropped
 * with it. Order is the input order.
 */
export function visibleToAi(rows: readonly WorkspaceRow[]): AiWorkspace[] {
  // Benches are only ever read from a VISIBLE parent below, so hiding a parent
  // takes its benches with it by construction: there is no second check to forget.
  const parents = rows.filter((row) => row.parentWorkspaceId === null && !isHiddenFromAi(row.settings));
  return parents.map((row) => ({
    id: row.id,
    name: row.name,
    main: row.isMain,
    description: aiDescription(row.settings),
    viewRootId: row.viewRootContentId,
    benches: rows
      .filter((bench) => bench.parentWorkspaceId === row.id)
      .map((bench) => ({ id: bench.id, name: bench.name, folderId: bench.viewRootContentId })),
  }));
}

/** Every id an AI may name: visible workspaces and their benches. */
export function aiVisibleIds(workspaces: readonly AiWorkspace[]): Set<string> {
  const ids = new Set<string>();
  for (const workspace of workspaces) {
    ids.add(workspace.id);
    for (const bench of workspace.benches) ids.add(bench.id);
  }
  return ids;
}

export type WorkspaceChoice =
  | { kind: "none" }
  | { kind: "found"; id: string; name: string }
  | { kind: "main" }
  | { kind: "unavailable" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What an AI meant by `workspaceId`: nothing, Main, one of the visible
 * workspaces or benches (by id, or by exact name when it is unambiguous), or
 * something it may not name. "Unavailable" is deliberately one answer for
 * "doesn't exist", "archived" and "hidden", so a hidden workspace can't be
 * found by probing.
 */
export function chooseWorkspace(workspaces: readonly AiWorkspace[], raw: string | null | undefined): WorkspaceChoice {
  const wanted = (raw ?? "").trim();
  if (!wanted) return { kind: "none" };
  if (wanted.toLowerCase() === "main") return { kind: "main" };
  const entries = workspaces.flatMap((workspace) => [
    { id: workspace.id, name: workspace.name },
    ...workspace.benches.map((bench) => ({ id: bench.id, name: bench.name })),
  ]);
  if (UUID.test(wanted)) {
    const hit = entries.find((entry) => entry.id === wanted.toLowerCase());
    return hit ? { kind: "found", id: hit.id, name: hit.name } : { kind: "unavailable" };
  }
  const byName = entries.filter((entry) => entry.name.trim().toLowerCase() === wanted.toLowerCase());
  return byName.length === 1 ? { kind: "found", id: byName[0].id, name: byName[0].name } : { kind: "unavailable" };
}
