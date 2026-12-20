/**
 * The facts an item's icon is chosen from, and how to read them off a tree node.
 * Pure (no React, no icons) so pure modules — the picker's row flattening, the
 * icon store — can use it; the drawing is `content-icon.tsx`.
 */

export interface ContentIconFacts {
  contentType: string;
  customIcon?: string | null;
  iconColor?: string | null;
  /** A charter-marked note (new `charter` stamp or the legacy `playbook`). */
  charter?: boolean;
  treeNodeKind?: "content" | "peopleGroup" | "person";
  /** A file's own name/type: the document glyph comes from these. */
  fileName?: string | null;
  mimeType?: string | null;
  /** A drawing's engine ("excalidraw", "mermaid", "diagrams-net"). */
  vizEngine?: string | null;
  shortcut?: { targetId: string | null; targetDeleted: boolean; targetContentType: string | null };
}

/** The slice of a tree node (full or lite) that the icon rules read. */
export interface IconSource {
  contentType: string;
  customIcon?: string | null;
  iconColor?: string | null;
  treeNodeKind?: string;
  note?: unknown;
  file?: { fileName?: string | null; mimeType?: string | null } | null;
  visualization?: { engine?: string | null } | null;
  shortcut?: { targetId: string | null; targetDeleted: boolean; targetContentType: string | null } | null;
}

export function iconFactsOf(node: IconSource): ContentIconFacts {
  const note = node.note as { charter?: boolean; playbook?: boolean } | null | undefined;
  return {
    contentType: node.contentType,
    customIcon: node.customIcon,
    iconColor: node.iconColor,
    charter: !!(note?.charter || note?.playbook),
    treeNodeKind: node.treeNodeKind as ContentIconFacts["treeNodeKind"],
    fileName: node.file?.fileName,
    mimeType: node.file?.mimeType,
    vizEngine: node.visualization?.engine,
    shortcut: node.shortcut
      ? {
          targetId: node.shortcut.targetId,
          targetDeleted: node.shortcut.targetDeleted,
          targetContentType: node.shortcut.targetContentType,
        }
      : undefined,
  };
}

/** Equal facts, equal key: lets a store skip a rewrite (and a re-render) when nothing changed. */
export function iconFactsKey(facts: ContentIconFacts): string {
  return JSON.stringify(facts);
}
