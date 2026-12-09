/**
 * API Type Definitions
 * 
 * TypeScript types for API request/response bodies and internal processing.
 */

import type { Prisma } from "@/lib/database/generated/prisma";
import type { JSONContent } from "@tiptap/core";
import type { StoredChatMessage, ChatMetadata } from "@/lib/domain/ai/types";
import type { ContentType } from "@/lib/domain/content/types";

// ============================================================
// CONTENT RESPONSE TYPES
// ============================================================

export interface ContentListItem {
  id: string;
  ownerId: string;
  title: string;
  slug: string;
  parentId: string | null;
  categoryId: string | null;
  peopleGroupId?: string | null;
  personId?: string | null;
  displayOrder: number;
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  customIcon: string | null;
  iconColor: string | null;
  contentType: ContentType;

  // Optional payload summaries
  folder?: {
    viewMode: string;
    sortMode: string | null;
    includeReferencedContent: boolean;
  };
  note?: {
    wordCount?: number;
    characterCount?: number;
    readingTime?: number;
  };
  file?: {
    fileName: string;
    mimeType: string;
    fileSize: string;
    uploadStatus: "uploading" | "ready" | "failed";
    url?: string | null;
    thumbnailUrl?: string | null;
    width?: number | null;
    height?: number | null;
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
    description?: string | null;
    resourceType?: string | null;
    resourceRelationship?: string | null;
    userIntent?: string | null;
  };
  chat?: {
    messageCount: number;
    lastMessage?: string;
  };
  childCount?: number;
}

export interface ContentDetailResponse {
  /**
   * Set when this node is a database row's page (plan Phase 5) — feeds the
   * breadcrumb so the page never reads as an orphan note.
   */
  promotedFromRow?: { rowId: string; tableId: string; tableTitle: string } | null;
  /** Tree visibility role — lets the row-page banner offer graduation. */
  role?: "primary" | "referenced";
  id: string;
  ownerId: string;
  title: string;
  slug: string;
  parentId: string | null;
  categoryId: string | null;
  peopleGroupId?: string | null;
  personId?: string | null;
  displayOrder: number;
  isPublished: boolean;
  customIcon: string | null;
  iconColor: string | null;
  contentType: ContentType;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;

  // Path A — Embedded drawings: when a visualization ContentNode is owned by a
  // note, these fields surface the link so the standalone viewer can render
  // read-only with a "Open in note" banner.
  ownedByNoteId?: string | null;
  ownedByNote?: {
    id: string;
    title: string;
  } | null;
  /** Live children that aren't references — what this item holds. */
  heldCount?: number;

  // Full payload data (one of these will be present)
  note?: {
    tiptapJson: JSONContent;
    searchText: string;
    metadata: Record<string, unknown>;
    /**
     * Deterministic hash of `tiptapJson` for optimistic-concurrency PATCH.
     * Clients should echo this back as the `If-Match` header on subsequent
     * PATCH requests; mismatched hashes get a 409 Conflict from the API.
     * Backwards compatible — optional in case older response payloads predate
     * the field.
     */
    bodyHash?: string;
    /**
     * When this BODY was last written (NotePayload.updatedAt), as an ISO
     * string. Distinct from the node's own `updatedAt`: a pure payload save
     * deliberately does not bump the ContentNode, so only this field can say
     * how old the server's text is. The conflict comparison shows it as
     * "they saved 4 min ago". Optional — older responses predate it.
     */
    updatedAt?: string;
  };
  file?: {
    fileName: string;
    fileExtension: string | null;
    mimeType: string;
    fileSize: string;
    checksum: string;
    storageProvider: "r2" | "s3" | "vercel";
    storageKey: string;
    storageUrl: string | null;
    storageMetadata: Record<string, unknown>;
    /** Extracted document text (PDF/doc body) — powers search + read-aloud. */
    searchText: string;
    uploadStatus: "uploading" | "ready" | "failed";
    uploadedAt: Date | null;
    uploadError: string | null;
    thumbnailUrl: string | null;
    width: number | null;
    height: number | null;
    duration: number | null;
  };
  html?: {
    html: string;
    isTemplate: boolean;
    templateSchema: Record<string, unknown> | null;
    templateMetadata: Record<string, unknown>;
    renderMode: string;
    templateEngine: string | null;
    /** `textBodyHash(html)` — echo it in `X-Body-Hash` when saving. */
    bodyHash?: string;
  };
  code?: {
    code: string;
    language: string;
    metadata: Record<string, unknown>;
    /** `textBodyHash(code)` — echo it in `X-Body-Hash` when saving. */
    bodyHash?: string;
  };
  /** Code and HTML items inside a Live Demo: the (outermost) demo, so the viewer can link to its preview. */
  enclosingDemo?: { id: string; title: string } | null;
  // Phase 2: Folder payload
  folder?: {
    viewMode: string;
    sortMode: string | null;
    viewPrefs: Record<string, unknown>;
    includeReferencedContent: boolean;
  };
  // Phase 2: External payload
  external?: {
    url: string;
    subtype: string;
    normalizedUrl?: string | null;
    canonicalUrl?: string | null;
    readingStatus?: "inbox" | "queue" | "reading" | "read" | "archived";
    description?: string | null;
    resourceType?: string | null;
    resourceRelationship?: string | null;
    userIntent?: string | null;
    sourceDomain?: string | null;
    sourceHostname?: string | null;
    faviconUrl?: string | null;
    preserveHtml?: boolean;
    preservedHtmlSnapshot?: Record<string, unknown> | null;
    preservedHtmlCapturedAt?: Date | null;
    captureMetadata?: Record<string, unknown>;
    matchMetadata?: Record<string, unknown>;
    preview: Record<string, unknown>;
  };
  // Visualization payload
  visualization?: {
    engine: string;
    config: Record<string, unknown>;
    data: Record<string, unknown>;
  };
  // Chat payload
  chat?: {
    messages: StoredChatMessage[];
    metadata: ChatMetadata;
  };
  /**
   * Shortcut target. `targetId: null` means the target was purged (permanently
   * broken); `targetDeleted` means it is in the trash and will heal if
   * restored. Never cached — see the GET handler.
   */
  shortcut?: {
    targetId: string | null;
    targetTitle: string | null;
    targetContentType: string | null;
    targetDeleted: boolean;
  };
}

// ============================================================
// REQUEST BODY TYPES
// ============================================================

export interface CreateContentRequest {
  title: string;
  parentId?: string | null;
  /**
   * "top" = first among its siblings. Sent by the file tree's inline create,
   * whose placeholder row is at the top. Absent = the default displayOrder
   * (0), so other callers — imports, AI tools, the extension — keep the order
   * they had (a bulk import placed "top" would reverse itself).
   *
   * `{ afterId }` = right after that sibling (the row a "+" create was made
   * beside — create-target.ts resolveCreateAnchor). Falls back to "top" when
   * the sibling isn't in the list.
   */
  position?: "top" | { afterId: string };
  categoryId?: string | null;
  peopleGroupId?: string | null;
  personId?: string | null;
  customIcon?: string | null;
  iconColor?: string | null;

  // Content type (exactly one should be specified)
  isFolder?: boolean;
  tiptapJson?: JSONContent;
  markdown?: string;
  html?: string;
  isTemplate?: boolean;
  templateSchema?: Record<string, unknown>;
  templateMetadata?: Record<string, unknown>;
  code?: string;
  language?: string;
  url?: string; // Phase 2: External link URL
  subtype?: string; // Phase 2: "website" | "application"
  canonicalUrl?: string;
  faviconUrl?: string | null;
  readingStatus?: "inbox" | "queue" | "reading" | "read" | "archived";
  description?: string | null;
  resourceType?: string | null;
  resourceRelationship?: string | null;
  userIntent?: string | null;
  preserveHtml?: boolean;
  preservedHtmlSnapshot?: Record<string, unknown> | null;
  captureMetadata?: Record<string, unknown>;
  matchMetadata?: Record<string, unknown>;

  // Visualization fields
  engine?: string; // "diagrams-net" | "excalidraw" | "mermaid"
  chartConfig?: Record<string, unknown>; // Engine-specific configuration
  chartData?: Record<string, unknown>; // Engine-specific data

  // Chat fields
  contentType?: string;
  chatMessages?: StoredChatMessage[];
  chatMetadata?: ChatMetadata;
  fromTemplateId?: string;

  // Phase 2: Folder-specific options (optional)
  viewMode?: "list" | "gallery" | "kanban" | "dashboard" | "canvas";
  sortMode?: string | null;
  includeReferencedContent?: boolean;

  /**
   * Create a shortcut pointing at this ContentNode. Presence of this field is
   * what selects the shortcut branch, matching how `url` selects external and
   * `engine` selects visualization.
   *
   * If the id names a shortcut, the server dereferences to ITS target rather
   * than chaining, so a shortcut always points at real content.
   */
  shortcutTargetId?: string;

  /** Live Demo fields, used with `contentType: "demo"` (extensions/live-demos/server/create.ts). */
  demo?: {
    slug?: string;
    expiresAt?: string | null;
    siteRootId?: string | null;
    source?: Record<string, unknown>;
  };
}

export interface UpdateContentRequest {
  title?: string;
  parentId?: string | null;
  categoryId?: string | null;
  isPublished?: boolean;
  customIcon?: string | null;
  iconColor?: string | null;
  displayOrder?: number;

  // Payload updates
  tiptapJson?: JSONContent;
  markdown?: string;
  html?: string;
  code?: string;
  language?: string;
  url?: string; // Phase 2: External link URL update
  canonicalUrl?: string | null;
  faviconUrl?: string | null;
  readingStatus?: "inbox" | "queue" | "reading" | "read" | "archived";
  description?: string | null;
  resourceType?: string | null;
  resourceRelationship?: string | null;
  userIntent?: string | null;
  preserveHtml?: boolean;
  preservedHtmlSnapshot?: Record<string, unknown> | null;
  captureMetadata?: Record<string, unknown>;
  matchMetadata?: Record<string, unknown>;

  // Phase 2: Folder payload updates
  viewMode?: "list" | "gallery" | "kanban" | "dashboard" | "canvas";
  sortMode?: string | null;
  includeReferencedContent?: boolean;
  viewPrefs?: Record<string, unknown>;

  // Visualization payload updates
  visualizationData?: Record<string, unknown>; // Engine-specific data (contains xml, elements, or source)

  // Chat payload updates
  chatMessages?: StoredChatMessage[];
  chatMetadata?: ChatMetadata;
}

export interface MoveContentRequest {
  contentId: string;
  targetParentId?: string | null;
  /** Legacy position: an index into the caller's view. Fallback only. */
  newDisplayOrder?: number;
  /**
   * The sibling the item goes immediately after (null = first). Preferred:
   * it means the same thing in the client's list and the server's.
   */
  afterId?: string | null;
}

export interface InitiateUploadRequest {
  fileName: string;
  fileSize: number;
  mimeType: string;
  checksum?: string;
  parentId?: string | null;
  title?: string;
  customIcon?: string | null;
  iconColor?: string | null;
  role?: "primary" | "referenced";
}

export interface FinalizeUploadRequest {
  contentId: string;
  uploadSuccess?: boolean;
  uploadError?: string;
  fileMetadata?: {
    width?: number;
    height?: number;
    duration?: number;
  };
}

export interface CreateStorageConfigRequest {
  provider: "r2" | "s3" | "vercel";
  displayName?: string;
  config: R2Config | S3Config | VercelConfig;
  isDefault?: boolean;
}

export interface UpdateStorageConfigRequest {
  displayName?: string;
  config?: R2Config | S3Config | VercelConfig;
  isDefault?: boolean;
  isActive?: boolean;
}

// ============================================================
// STORAGE PROVIDER CONFIG TYPES
// ============================================================

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export interface S3Config {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export interface VercelConfig {
  token: string;
}

export type StorageConfig = R2Config | S3Config | VercelConfig;

// ============================================================
// PRISMA WHERE CLAUSE TYPES
// ============================================================

export type ContentWhereInput = Prisma.ContentNodeWhereInput & {
  OR?: Array<{
    title?: { contains: string; mode: "insensitive" };
    notePayload?: { searchText?: { contains: string; mode: "insensitive" } };
    htmlPayload?: { searchText?: { contains: string; mode: "insensitive" } };
    codePayload?: { searchText?: { contains: string; mode: "insensitive" } };
  }>;
};

// ============================================================
// PAYLOAD DATA TYPES (for creation)
// ============================================================

export type CreatePayloadData =
  | { folderPayload: { create: Prisma.FolderPayloadCreateWithoutContentInput } }
  | { notePayload: { create: Prisma.NotePayloadCreateWithoutContentInput } }
  | { filePayload: { create: Prisma.FilePayloadCreateWithoutContentInput } }
  | { htmlPayload: { create: Prisma.HtmlPayloadCreateWithoutContentInput } }
  | { codePayload: { create: Prisma.CodePayloadCreateWithoutContentInput } }
  | { externalPayload: { create: Prisma.ExternalPayloadCreateWithoutContentInput } }
  | { visualizationPayload: { create: Prisma.VisualizationPayloadCreateWithoutContentInput } }
  | { chatPayload: { create: Prisma.ChatPayloadCreateWithoutContentInput } }
  | { workflowPayload: { create: Prisma.WorkflowPayloadCreateWithoutContentInput } }
  | { dataPayload: { create: Prisma.DataPayloadCreateWithoutContentInput } }
  | { shortcutPayload: { create: Prisma.ShortcutPayloadCreateWithoutContentInput } }
  | { envPayload: { create: Prisma.EnvPayloadCreateWithoutContentInput } }
  | Record<string, never>; // Empty object for backward compatibility only
