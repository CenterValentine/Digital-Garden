/**
 * Content Types & Type System
 *
 * Type definitions for the ContentNode v2.0 architecture with explicit discriminants.
 * ContentType is STORED in the database as an enum field (no longer derived).
 */

import type { Prisma } from "@/lib/database/generated/prisma";
import type { KeptSort } from "./sibling-order";

// ============================================================
// CONTENT TYPES (Explicit discriminant enum)
// ============================================================

export type ContentType =
  | "folder" // FolderPayload (view mode, sorting)
  | "note" // NotePayload exists
  | "file" // FilePayload exists
  | "html" // HtmlPayload exists
  | "template" // HtmlPayload with isTemplate=true
  | "code" // CodePayload exists
  // Phase 2: New content types
  | "external" // ExternalPayload exists
  | "chat" // ChatPayload exists
  | "visualization" // VisualizationPayload exists
  | "data" // DataPayload exists
  | "hope" // HopePayload exists
  | "workflow" // WorkflowPayload exists
  | "shortcut" // ShortcutPayload exists — pointer to another ContentNode
  | "demo" // DemoPayload exists — Live Demo, a site published from its children (LIVE-DEMOS-PLAN.md)
  | "env"; // EnvPayload exists — encrypted secrets; only entry NAMES leave the server (lib/domain/env)

export type PayloadType = Exclude<ContentType, "folder" | "template">;

// ============================================================
// TREE NODE TYPE (for react-arborist)
// ============================================================

/**
 * TreeNode interface for file tree rendering
 * Matches the structure returned by GET /api/content/content/tree
 */
export interface TreeNode {
  id: string;
  title: string;
  slug: string;
  parentId: string | null;
  /**
   * Visibility role. "referenced" nodes are owned media/attachments. In the
   * tree they are partitioned out of `children` into the parent's
   * `references` array and revealed by that parent's count chip, so they
   * never interleave with primary content.
   */
  role?: "primary" | "referenced";
  /**
   * For referenced rows: how the row belongs to its note (tree API).
   *  - "text"  — it is IN a note's text (an image or audio embedded there),
   *    linked from that note; it stays with that note.
   *  - "filed" — it is filed under the note (a chat replying to it, an AI
   *    document made from it, something dragged onto it) but not in its
   *    text; it can be moved to another note.
   * `inTextOf` names the note whose text holds it (the oldest live one).
   * `filedWithNote`: it is filed with a note (ownedByNoteId), which places
   * it — a note's text taking it or letting it go never moves it
   * (in-text-media.ts).
   */
  reference?: {
    via: "text" | "filed";
    inTextOf: { id: string; title: string } | null;
    filedWithNote?: boolean;
  };
  /**
   * Referenced children, held apart from `children`. The tree splices these
   * back in (flagged via `isNestedReference`) when the parent's chip is
   * expanded — see `expandReferences` in FileTree.
   */
  references?: TreeNode[];
  /**
   * Set by the client transform, not the API: marks a node as currently
   * rendered inside a parent's reference block so FileNode can draw the wash,
   * rail and extra indent.
   */
  isNestedReference?: boolean;
  /** Position within the reference block, for rounding the block's corners. */
  referenceEdge?: "first" | "last" | "only" | "middle";
  /**
   * The database this node is a promoted row of (plan Phase 5). Grants the
   * one non-folder drop the tree allows besides reference-onto-note: a row
   * page may be dropped back into ITS OWN database.
   */
  promotedFromTableId?: string | null;
  /**
   * Status-dot state. "none" renders nothing — the overwhelming majority of
   * nodes, which have never been published and need no status.
   */
  publishState?: "none" | "live" | "withdrawn";
  peopleGroupId?: string | null;
  personId?: string | null;
  displayOrder: number;
  customIcon: string | null;
  iconColor: string | null;
  isPublished: boolean;
  contentType: ContentType;
  children: TreeNode[];
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  treeNodeKind?: "content" | "peopleGroup" | "person";
  peopleMount?: {
    mountId: string;
    groupId?: string;
    personId?: string;
  };

  // Optional payload summaries. The tree API assigns the note's full
  // `NotePayload.metadata` here, so playbook markers ride along (v3.6) — the
  // file-tree badge + Mark/Unmark menu read them without an extra fetch.
  note?: {
    wordCount?: number;
    characterCount?: number;
    readingTime?: number;
    /** Marked as a playbook (metadata.playbook). */
    /** Charter flag — new stamp (P0a). */
    charter?: boolean;
    /** Charter description — new stamp (P0a). */
    charterDescription?: string;
    /** Legacy pre-rename charter flag; read-only compatibility. */
    playbook?: boolean;
    /** One-line description shown in the /playbook picker. */
    playbookDescription?: string;
  };
  folder?: {
    viewMode: string;
    sortMode: string | null;
    includeReferencedContent: boolean;
    /** The sort this folder keeps (sibling-order.ts `KeptSort`); absent = manual. */
    treeSort?: KeptSort | null;
  };
  file?: {
    fileName: string;
    mimeType: string;
    fileSize: string;
    uploadStatus: "uploading" | "ready" | "failed";
    thumbnailUrl?: string | null;
    /** A .docx marked as a document template (storageMetadata.custom.docxTemplate). */
    isDocxTemplate?: boolean;
  };
  html?: {
    isTemplate: boolean;
  };
  code?: {
    language: string;
  };
  external?: {
    url: string;
    subtype: string;
    readingStatus?: string;
    faviconUrl?: string | null;
    preserveHtml?: boolean;
  };
  visualization?: {
    engine: string;
  };
  /**
   * Shortcut target summary. Present on `contentType: "shortcut"` rows.
   *
   * The row renders the TARGET's icon and opens the TARGET on click, so the
   * summary carries enough to do both without a second fetch.
   *
   * Two distinct broken states, deliberately kept apart:
   *  - `targetId === null` — the target was hard-deleted (trash purge) and the
   *    FK was nulled. Permanently broken; nothing can restore it.
   *  - `targetDeleted === true` — the target is in the trash. The pointer
   *    survives, so restoring the target heals this shortcut with no repair
   *    step. This is why brokenness is computed live rather than stored.
   */
  shortcut?: {
    targetId: string | null;
    targetContentType: string | null;
    targetTitle: string | null;
    targetDeleted: boolean;
  };
  /**
   * The real ContentNode id this row mirrors, for synthesized projection rows.
   * Set by the client transform for rows inside an expanded shortcut-folder,
   * and by the tree API for window reference rows. Mirror rows carry a
   * path-scoped synthetic `id` (see `shortcut-mirror.ts` /
   * `window-reference.ts`), so every action that touches real content must
   * route through this instead.
   */
  mirrorOf?: string;
  /**
   * Marks that same synthesized row as a PROJECTION. Nothing may be stored
   * under it — a drop onto it forwards to the real folder — so it never
   * becomes a second home for content. Dragging a shortcut's row moves the
   * real item it stands for (`mirrorOf`), not the row (owner call 2026-10-05:
   * rearranging through a shortcut without going to the source folder).
   * Window-reference rows (`windowRef`) stay undraggable: they're derived links.
   */
  isShortcutMirror?: boolean;
  /**
   * Present only on rows the tree API derived from a `window-ref` edge: this
   * row sits in a note's Reference Drawer because that note contains a Note
   * Window block targeting it. Carries the mirror-row contract above (id is
   * `wref:<hostId>/<targetId>`, `mirrorOf` is the target) plus this marker so
   * the row can render a window badge instead of a shortcut arrow. Derived
   * per fetch, never stored — a retargeted window rewrites its edges on the
   * next save and the row simply stops being synthesized.
   */
  windowRef?: { targetId: string };
}

// ============================================================
// PRISMA INCLUDE HELPERS
// ============================================================

/**
 * Standard include for fetching content with payloads
 */
export const CONTENT_WITH_PAYLOADS = {
  // Phase 1 payloads
  notePayload: true,
  filePayload: true,
  htmlPayload: true,
  codePayload: true,

  // Phase 2 payloads
  folderPayload: true,
  externalPayload: true,
  chatPayload: true,
  visualizationPayload: true,
  dataPayload: true,
  hopePayload: true,
  workflowPayload: true,

  // Shortcut: include the target's summary, not just the pointer. Brokenness
  // is derived from the target's deletedAt, so the pointer alone cannot tell a
  // live shortcut from a trashed one.
  shortcutPayload: {
    include: {
      target: {
        select: { id: true, title: true, contentType: true, deletedAt: true },
      },
    },
  },

  // Promotion provenance (DATABASE-CONTENT-TYPE-PLAN Phase 5): when this
  // node IS a database row's page, carry enough to render the breadcrumb —
  // without it, a promoted row reached from search or a backlink reads as
  // an orphan note with a strange title.
  promotedFromRow: {
    select: {
      id: true,
      tableId: true,
      table: { select: { content: { select: { title: true } } } },
    },
  },
} as const;

/**
 * Standard include for file tree queries (metadata only)
 */
export const CONTENT_TREE_SELECT = {
  id: true,
  title: true,
  slug: true,
  parentId: true,
  displayOrder: true,
  customIcon: true,
  iconColor: true,
  isPublished: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,

  // Payload metadata (not full content)
  notePayload: {
    select: {
      metadata: true,
    },
  },
  filePayload: {
    select: {
      fileName: true,
      mimeType: true,
      fileSize: true,
      uploadStatus: true,
      thumbnailUrl: true,
    },
  },
  htmlPayload: {
    select: {
      isTemplate: true,
    },
  },
  codePayload: {
    select: {
      language: true,
    },
  },

  children: true, // For recursive queries
} as const;

// ============================================================
// TYPE GUARDS
// ============================================================

export type ContentNodeWithPayloads = Prisma.ContentNodeGetPayload<{
  include: typeof CONTENT_WITH_PAYLOADS;
}>;

/**
 * Type guard: Check if content is a folder
 */
export function isFolder(content: ContentNodeWithPayloads): boolean {
  return content.contentType === "folder";
}

/**
 * Type guard: Check if content is a note
 */
export function isNote(
  content: ContentNodeWithPayloads
): content is ContentNodeWithPayloads & {
  notePayload: NonNullable<ContentNodeWithPayloads["notePayload"]>;
} {
  return content.contentType === "note";
}

/**
 * Type guard: Check if content is a file
 */
export function isFile(
  content: ContentNodeWithPayloads
): content is ContentNodeWithPayloads & {
  filePayload: NonNullable<ContentNodeWithPayloads["filePayload"]>;
} {
  return content.contentType === "file";
}

/**
 * Type guard: Check if content is HTML
 */
export function isHtml(
  content: ContentNodeWithPayloads
): content is ContentNodeWithPayloads & {
  htmlPayload: NonNullable<ContentNodeWithPayloads["htmlPayload"]>;
} {
  return content.contentType === "html";
}

/**
 * Type guard: Check if content is a template
 */
export function isTemplate(
  content: ContentNodeWithPayloads
): content is ContentNodeWithPayloads & {
  htmlPayload: NonNullable<ContentNodeWithPayloads["htmlPayload"]>;
} {
  return content.contentType === "template";
}

/**
 * Type guard: Check if content is code
 */
export function isCode(
  content: ContentNodeWithPayloads
): content is ContentNodeWithPayloads & {
  codePayload: NonNullable<ContentNodeWithPayloads["codePayload"]>;
} {
  return content.contentType === "code";
}

// ============================================================
// DISCRIMINATED UNION TYPES
// ============================================================

/**
 * Type-safe discriminated unions for ContentNode variants
 * The contentType field acts as the discriminant
 */

export type FolderNode = ContentNodeWithPayloads & {
  contentType: "folder";
  folderPayload: NonNullable<ContentNodeWithPayloads["folderPayload"]>;
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type NoteNode = ContentNodeWithPayloads & {
  contentType: "note";
  notePayload: NonNullable<ContentNodeWithPayloads["notePayload"]>;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type FileNode = ContentNodeWithPayloads & {
  contentType: "file";
  notePayload: null;
  filePayload: NonNullable<ContentNodeWithPayloads["filePayload"]>;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type HtmlNode = ContentNodeWithPayloads & {
  contentType: "html";
  notePayload: null;
  filePayload: null;
  htmlPayload: NonNullable<ContentNodeWithPayloads["htmlPayload"]>;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type TemplateNode = ContentNodeWithPayloads & {
  contentType: "template";
  notePayload: null;
  filePayload: null;
  htmlPayload: NonNullable<ContentNodeWithPayloads["htmlPayload"]>;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type CodeNode = ContentNodeWithPayloads & {
  contentType: "code";
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: NonNullable<ContentNodeWithPayloads["codePayload"]>;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

// Phase 2 discriminated union types

export type ExternalNode = ContentNodeWithPayloads & {
  contentType: "external";
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: NonNullable<ContentNodeWithPayloads["externalPayload"]>;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type ChatNode = ContentNodeWithPayloads & {
  contentType: "chat";
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: NonNullable<ContentNodeWithPayloads["chatPayload"]>;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type VisualizationNode = ContentNodeWithPayloads & {
  contentType: "visualization";
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: NonNullable<ContentNodeWithPayloads["visualizationPayload"]>;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: null;
};

export type DataNode = ContentNodeWithPayloads & {
  contentType: "data";
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: NonNullable<ContentNodeWithPayloads["dataPayload"]>;
  hopePayload: null;
  workflowPayload: null;
};

export type HopeNode = ContentNodeWithPayloads & {
  contentType: "hope";
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: NonNullable<ContentNodeWithPayloads["hopePayload"]>;
  workflowPayload: null;
};

export type WorkflowNode = ContentNodeWithPayloads & {
  contentType: "workflow";
  notePayload: null;
  filePayload: null;
  htmlPayload: null;
  codePayload: null;
  folderPayload: null;
  externalPayload: null;
  chatPayload: null;
  visualizationPayload: null;
  dataPayload: null;
  hopePayload: null;
  workflowPayload: NonNullable<ContentNodeWithPayloads["workflowPayload"]>;
};

/**
 * Union of all typed content nodes
 * TypeScript can narrow this based on contentType checks
 */
export type TypedContentNode =
  | FolderNode
  | NoteNode
  | FileNode
  | HtmlNode
  | TemplateNode
  | CodeNode
  | ExternalNode
  | ChatNode
  | VisualizationNode
  | DataNode
  | HopeNode
  | WorkflowNode;

// ============================================================
// UPLOAD STATUS
// ============================================================

export const UploadStatus = {
  UPLOADING: "uploading" as const,
  READY: "ready" as const,
  FAILED: "failed" as const,
};

export type UploadStatusType = (typeof UploadStatus)[keyof typeof UploadStatus];

/**
 * Check if file is ready for viewing
 */
export function isFileReady(content: ContentNodeWithPayloads): boolean {
  if (!isFile(content)) return false;
  return content.filePayload.uploadStatus === UploadStatus.READY;
}

/**
 * Check if file upload failed
 */
export function isFileFailed(content: ContentNodeWithPayloads): boolean {
  if (!isFile(content)) return false;
  return content.filePayload.uploadStatus === UploadStatus.FAILED;
}

// ============================================================
// DISPLAY HELPERS
// ============================================================

/**
 * Get human-readable content type label
 */
export function getContentTypeLabel(type: ContentType): string {
  const labels: Record<ContentType, string> = {
    folder: "Folder",
    note: "Note",
    file: "File",
    html: "HTML",
    template: "Template",
    code: "Code",
    // Phase 2
    external: "External Link",
    chat: "Chat",
    visualization: "Visualization",
    data: "Data Table",
    hope: "Hope/Goal",
    workflow: "Workflow",
    shortcut: "Shortcut",
    demo: "Live Demo",
    env: "Environment",
  };
  return labels[type];
}

/**
 * Get content type icon name (Lucide)
 */
export function getContentTypeIcon(type: ContentType): string {
  const icons: Record<ContentType, string> = {
    folder: "Folder",
    note: "FileText",
    file: "File",
    html: "FileCode",
    template: "FileCode2",
    code: "Code",
    // Phase 2
    external: "ExternalLink",
    chat: "MessageSquare",
    visualization: "Activity",
    data: "Table",
    hope: "Target",
    workflow: "Workflow",
    // Fallback only — a shortcut row renders its TARGET's icon plus a corner
    // arrow badge (see FileNode.getIcon). This is what shows when the target
    // type is unknown, i.e. the shortcut is broken.
    shortcut: "ArrowUpRight",
    demo: "Globe",
    env: "KeyRound",
  };
  return icons[type];
}
