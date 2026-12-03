/**
 * Content API - Individual Item Operations
 *
 * GET    /api/content/content/[id] - Get content by ID
 * PATCH  /api/content/content/[id] - Update content
 * DELETE /api/content/content/[id] - Delete content (soft delete)
 *
 * Phase 2 vertical slice: all three handlers run under withRouteTrace
 * with nested spans for auth / content / access / write paths.
 */

import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import type { Prisma } from "@/lib/database/generated/prisma";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";
import { maybeRippleFromEdit } from "@/lib/domain/ai-context/context-refresh";
import { prisma } from "@/lib/database/client";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { getOptionalBrowserExtensionBearerAuth } from "@/lib/domain/browser-bookmarks/http";
import {
  generateUniqueSlug,
  extractSearchTextFromTipTap,
  extractSearchTextFromHtml,
  extractSearchTextFromCode,
  markdownToTiptap,
  CONTENT_WITH_PAYLOADS,
} from "@/lib/domain/content";
import { normalizeUrl } from "@/lib/domain/content/external-validation";
import { syncContentTags } from "@/lib/domain/content/tag-sync";
import { recordNoteHistory } from "@/lib/domain/content/note-history";
import {
  syncImageReferences,
  softDeleteIfOrphaned,
} from "@/lib/domain/content/image-refs";
import { syncWindowReferences } from "@/lib/domain/content/window-refs";
import { mergeSoloCollaborationCopy } from "@/lib/domain/collaboration/documents";
import { syncPersonMentions } from "@/lib/domain/content/person-mention-sync";
import {
  resolveContentAccess,
  resolveContentAccessFromNode,
} from "@/lib/domain/collaboration/access";
import {
  getCachedContent,
  invalidateCachedContent,
  setCachedContent,
} from "@/lib/domain/content/content-cache";
import { ensureWebResourceForExternalContent } from "@/lib/domain/browser-extension";
import type { JSONContent } from "@tiptap/core";
import { getServerExtensions } from "@/lib/domain/editor/extensions-server";
import { sanitizeTipTapJsonWithExtensions } from "@/lib/domain/editor/unsupported-content";
import {
  forkTraceContext,
  logger,
  spanPayload,
  withRouteTrace,
  withSpan,
} from "@/lib/core/logger";
import crypto from "node:crypto";

/**
 * Stable JSON serialization with deep-sorted object keys.
 *
 * `JSON.stringify` emits keys in insertion order, which is NOT stable across the
 * round-trip a note body takes: `sanitizeTipTapJsonWithExtensions` rebuilds the
 * node tree (reordering `type`/`attrs`/`content`), and Postgres JSONB doesn't
 * preserve key order on store/read. So two byte-different serializations of the
 * SAME content would hash differently — tripping a false `If-Match` conflict on
 * every save. Sorting keys makes the hash purely content-based; array order
 * (which is semantically meaningful in TipTap) is preserved.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const body = Object.keys(obj)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
    .join(",");
  return `{${body}}`;
}

/**
 * Deterministic short hash of the tiptap JSON body. Used for `If-Match`
 * preconditions on PATCH so clients can prove they're updating the version
 * of the document they last saw. Slicing to 64 hex chars (SHA-256 truncated)
 * keeps the header value compact while preserving negligible collision risk
 * for per-document version checks.
 *
 * Hashes a canonical (key-sorted) serialization so the hash compares CONTENT,
 * not serialization order — see `stableStringify`.
 */
function hashTiptap(json: unknown): string {
  return crypto
    .createHash("sha256")
    .update(stableStringify(json))
    .digest("hex")
    .slice(0, 64);
}
import type {
  ContentDetailResponse,
  UpdateContentRequest,
} from "@/lib/domain/content/api-types";
import type { StoredChatMessage } from "@/lib/domain/ai/types";
import { softDeleteConversation } from "@/lib/features/conversations";
import { trashDescendants } from "@/lib/features/trash";
import { supportsCustomIcon } from "@/lib/domain/content/document-icons";
import { publishConversationEvent } from "@/lib/features/conversations/events";

type Params = Promise<{ id: string }>;

const ROUTE_PATH = "/api/content/content/[id]";

// Shared Prisma query for content-by-id with all payload relations. Extracted
// so the GET handler can call it cleanly from inside withSpan without
// duplicating the include shape.
function fetchContentRow(id: string) {
  return prisma.contentNode.findUnique({
    where: { id },
    include: {
      ...CONTENT_WITH_PAYLOADS,
      // Path A: include the owning note (if any) so the standalone viewer
      // can render read-only and link back. Kept inline to avoid widening
      // CONTENT_WITH_PAYLOADS for every caller.
      ownedByNote: { select: { id: true, title: true } },
      // How much this item holds (live, non-reference children): the main
      // panel shows a note's Contents section only when it holds something,
      // and needs this when the scoped tree doesn't show the note.
      _count: {
        select: { children: { where: { deletedAt: null, ownedByNoteId: null } } },
      },
    },
  });
}

async function getRequestUserId(request: NextRequest) {
  // The bearer check is fast when no Authorization header is present (the
  // common path for browser requests); we still wrap it so a slow token
  // validation in extension-driven traffic is visible. session_lookup is
  // the expected hot phase — sub-spanning it separates the cookie-only
  // auth class from extension-token auth in trace replays.
  const extensionAuth = await withSpan(
    { layer: "auth", name: "bearer_check" },
    { summary: "extension bearer token" },
    async (span) => {
      const result = await getOptionalBrowserExtensionBearerAuth(request);
      span.attr("present", result?.user?.id ? true : false);
      return result;
    },
  );
  if (extensionAuth?.user?.id) {
    return extensionAuth.user.id;
  }

  const session = await withSpan(
    { layer: "auth", name: "session_lookup" },
    { summary: "session cookie + user row" },
    async () => requireAuth(),
  );
  return session.user.id;
}

function getExternalDomainParts(url: string) {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    const parts = hostname.split(".").filter(Boolean);
    return {
      hostname,
      domain:
        parts.length >= 2
          ? `${parts[parts.length - 2]}.${parts[parts.length - 1]}`
          : hostname,
    };
  } catch {
    return { hostname: null, domain: null };
  }
}

function formatExternalResponse(payload: {
  url: string;
  subtype: string | null;
  normalizedUrl: string | null;
  canonicalUrl: string | null;
  readingStatus: "inbox" | "queue" | "reading" | "read" | "archived";
  description: string | null;
  resourceType: string | null;
  resourceRelationship: string | null;
  userIntent: string | null;
  sourceDomain: string | null;
  sourceHostname: string | null;
  faviconUrl: string | null;
  preserveHtml: boolean;
  preservedHtmlSnapshot: unknown;
  preservedHtmlCapturedAt: Date | null;
  captureMetadata: unknown;
  matchMetadata: unknown;
  preview: unknown;
}) {
  return {
    url: payload.url,
    subtype: payload.subtype || "website",
    normalizedUrl: payload.normalizedUrl,
    canonicalUrl: payload.canonicalUrl,
    readingStatus: payload.readingStatus,
    description: payload.description,
    resourceType: payload.resourceType,
    resourceRelationship: payload.resourceRelationship,
    userIntent: payload.userIntent,
    sourceDomain: payload.sourceDomain,
    sourceHostname: payload.sourceHostname,
    faviconUrl: payload.faviconUrl,
    preserveHtml: payload.preserveHtml,
    preservedHtmlSnapshot: payload.preservedHtmlSnapshot as Record<string, unknown> | null,
    preservedHtmlCapturedAt: payload.preservedHtmlCapturedAt,
    captureMetadata: payload.captureMetadata as Record<string, unknown>,
    matchMetadata: payload.matchMetadata as Record<string, unknown>,
    preview: payload.preview as Record<string, unknown>,
  };
}

// ============================================================
// GET /api/content/content/[id] - Get Content
// ============================================================

export async function GET(
  request: NextRequest,
  { params }: { params: Params }
) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const { id } = await params;

      // Auth and payload don't share data — userId is only consumed by the
      // access check below, and the payload query keys on `id` from params.
      // Running them in parallel saves the smaller of the two phases on
      // every request (~150ms avg, per the baseline traces measured before
      // this change).
      //
      // forkTraceContext wraps each branch so its spans get an isolated
      // AsyncLocalStorage scope. Without that, Promise.all's two synchronous
      // startSpan calls would both modify the same spanStack — the second
      // span would be recorded as the first's child, and sub-spans inside
      // either branch could see the sibling branch's span as their parent.
      // Wall-clock parallelism still works without the fork, but the trace
      // replay would misleadingly nest the two siblings.
      const [userId, payloadResult] = await Promise.all([
        forkTraceContext(() => withSpan(
          { layer: "auth", name: "session" },
          { summary: "session lookup" },
          async () => getRequestUserId(request),
        )),
        forkTraceContext(() => withSpan(
          { layer: "content", name: "payload" },
          { attrs: { content_id: id }, summary: id },
          async (span): Promise<
            | { kind: "cached"; response: ContentDetailResponse }
            | { kind: "fresh"; row: Awaited<ReturnType<typeof fetchContentRow>> }
          > => {
            // Server-side content cache — bypasses Prisma + Neon RTT entirely
            // on warm hits. Sub-span timings showed the SQL roundtrip is
            // dominated by network (us-west-2) and serverless compute warm-up
            // rather than query execution; caching is the highest-leverage
            // intervention.
            // `?fresh=1`: the client wrote to the tree within the cache's TTL
            // through a route that can't clear this module's cache (moves,
            // view changes — state/content-tree-version-store.ts). Skip the
            // read; the fresh row still repopulates the entry below.
            const wantsFresh = request.nextUrl.searchParams.get("fresh") === "1";
            const cached = wantsFresh ? undefined : getCachedContent(id);
            if (wantsFresh) span.attr("cache", "bypass");
            if (cached) {
              span
                .attr("cache", "hit")
                .attr("kind", cached.contentType)
                .summary(`${id} ${cached.contentType} (cached)`);
              return { kind: "cached", response: cached };
            }
            span.attr("cache", "miss");

            // Sub-span the SQL roundtrip so we can separate Prisma/network
            // cost from the spanPayload sidecar write and any other JS
            // work in the parent.
            const result = await withSpan(
              { layer: "content", name: "payload_query" },
              { summary: `findUnique ${id}` },
              () => fetchContentRow(id),
            );
            if (result) {
              const payloadKinds = [
                "notePayload",
                "filePayload",
                "htmlPayload",
                "codePayload",
                "folderPayload",
                "externalPayload",
                "chatPayload",
                "visualizationPayload",
                "dataPayload",
                "hopePayload",
                "workflowPayload",
              ] as const;
              const present = payloadKinds.filter(
                (k) => (result as unknown as Record<string, unknown>)[k] != null,
              );
              span
                .attr("kind", result.contentType)
                .attr("payload_joins_hit", present.length)
                .attr("payload_joins_total", payloadKinds.length)
                .summary(`${id} ${result.contentType}`);
              if (result.notePayload?.tiptapJson) {
                const tiptapChars = JSON.stringify(
                  result.notePayload.tiptapJson,
                ).length;
                span.attr("tiptap_chars", tiptapChars);
              }
              await spanPayload(span, "content_response", result);
            } else {
              span.attr("found", false).summary(`${id} not found`);
            }
            return { kind: "fresh", row: result };
          },
        )),
      ]);

      // Cache-hit path: skip response building, run access on cached metadata,
      // return the stored response. Saves Prisma query + response assembly.
      if (payloadResult.kind === "cached") {
        const cached = payloadResult.response;
        const cachedAccessGranted = await withSpan(
          { layer: "content", name: "access" },
          { attrs: { content_id: id, require: "view", cache: "hit" } },
          async (span) => {
            try {
              await resolveContentAccessFromNode(prisma, {
                content: {
                  id: cached.id,
                  ownerId: cached.ownerId,
                  contentType: cached.contentType,
                  deletedAt: cached.deletedAt,
                },
                userId,
                require: "view",
              });
              span.attr("granted", true);
              return true;
            } catch {
              span.attr("granted", false).summary("denied");
              return false;
            }
          },
        );
        if (!cachedAccessGranted) {
          return NextResponse.json(
            {
              success: false,
              error: { code: "FORBIDDEN", message: "Access denied" },
            },
            { status: 403 }
          );
        }
        return NextResponse.json({ success: true, data: cached });
      }

      // Fresh path: existing build-response + cache-populate flow. We alias
      // the row back to `content` so the response-building code below reads
      // unchanged from the pre-cache shape.
      const content = payloadResult.row;
      if (!content) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Content not found",
            },
          },
          { status: 404 }
        );
      }

      const accessGranted = await withSpan(
        { layer: "content", name: "access" },
        { attrs: { content_id: id, require: "view" } },
        async (span) => {
          try {
            // resolveContentAccessFromNode skips the duplicate findFirst
            // that the original resolveContentAccess would issue — we
            // already have the content row from the payload span above.
            // Saves one DB round trip per request.
            await resolveContentAccessFromNode(prisma, {
              content: {
                id: content.id,
                ownerId: content.ownerId,
                contentType: content.contentType,
                deletedAt: content.deletedAt,
              },
              userId,
              require: "view",
            });
            span.attr("granted", true);
            return true;
          } catch {
            span.attr("granted", false).summary("denied");
            return false;
          }
        },
      );

      if (!accessGranted) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "FORBIDDEN",
              message: "Access denied",
            },
          },
          { status: 403 }
        );
      }

      // Format response
      const response: ContentDetailResponse = {
        id: content.id,
        ownerId: content.ownerId,
        title: content.title,
        slug: content.slug,
        parentId: content.parentId,
        categoryId: content.categoryId,
        displayOrder: content.displayOrder,
        isPublished: content.isPublished,
        customIcon: content.customIcon,
        iconColor: content.iconColor,
        contentType: content.contentType,
        createdAt: content.createdAt,
        updatedAt: content.updatedAt,
        deletedAt: content.deletedAt,
        ownedByNoteId: content.ownedByNoteId,
        ownedByNote: content.ownedByNote
          ? { id: content.ownedByNote.id, title: content.ownedByNote.title }
          : null,
        heldCount: content._count?.children ?? 0,
        // ContentRole also holds "system"; the banner cares only about the
        // primary/referenced pair, so anything else is simply not sent.
        role:
          content.role === "primary" || content.role === "referenced"
            ? content.role
            : undefined,
        promotedFromRow: content.promotedFromRow
          ? {
              rowId: content.promotedFromRow.id,
              tableId: content.promotedFromRow.tableId,
              tableTitle: content.promotedFromRow.table.content.title,
            }
          : null,
      };

      // Include full payload data
      if (content.notePayload) {
        response.note = {
          tiptapJson: content.notePayload.tiptapJson as Record<string, unknown>,
          searchText: content.notePayload.searchText,
          metadata: content.notePayload.metadata as Record<string, unknown>,
          // bodyHash lets clients echo it back as `If-Match` on PATCH for
          // optimistic-concurrency protection against the editor-mount-race
          // overwrite class. Backwards compatible: clients that ignore the
          // field continue working unchanged.
          bodyHash: hashTiptap(content.notePayload.tiptapJson),
          // When this body was last written. The conflict comparison shows it
          // as "they saved 4 min ago" — the fact that most often settles which
          // version to keep. ContentNode.updatedAt cannot stand in: pure
          // payload saves deliberately do not bump it.
          updatedAt: content.notePayload.updatedAt.toISOString(),
        };
      }
      if (content.filePayload) {
        response.file = {
          fileName: content.filePayload.fileName,
          fileExtension: content.filePayload.fileExtension,
          mimeType: content.filePayload.mimeType,
          fileSize: content.filePayload.fileSize.toString(),
          checksum: content.filePayload.checksum,
          storageProvider: content.filePayload.storageProvider,
          storageKey: content.filePayload.storageKey,
          storageUrl: content.filePayload.storageUrl,
          storageMetadata: content.filePayload.storageMetadata as Record<string, unknown>,
          // Extracted document text (PDF/doc body) — powers search and the
          // "read aloud" whole-document Listen for file content types.
          searchText: content.filePayload.searchText,
          uploadStatus: content.filePayload.uploadStatus,
          uploadedAt: content.filePayload.uploadedAt,
          uploadError: content.filePayload.uploadError,
          thumbnailUrl: content.filePayload.thumbnailUrl,
          width: content.filePayload.width,
          height: content.filePayload.height,
          duration: content.filePayload.duration,
        };
      }
      if (content.htmlPayload) {
        response.html = {
          html: content.htmlPayload.html,
          isTemplate: content.htmlPayload.isTemplate,
          templateSchema: content.htmlPayload.templateSchema as Record<string, unknown>,
          templateMetadata: content.htmlPayload.templateMetadata as Record<string, unknown>,
          renderMode: content.htmlPayload.renderMode,
          templateEngine: content.htmlPayload.templateEngine,
        };
      }
      if (content.codePayload) {
        response.code = {
          code: content.codePayload.code,
          language: content.codePayload.language,
          metadata: content.codePayload.metadata as Record<string, unknown>,
        };
      }
      // Phase 2: Folder payload
      if (content.folderPayload) {
        response.folder = {
          viewMode: content.folderPayload.viewMode,
          sortMode: content.folderPayload.sortMode,
          viewPrefs: content.folderPayload.viewPrefs as Record<string, unknown>,
          includeReferencedContent: content.folderPayload.includeReferencedContent,
        };
      }
      // Phase 2: External payload
      if (content.externalPayload) {
        response.external = formatExternalResponse(content.externalPayload);
      }
      // Visualization payload
      if (content.visualizationPayload) {
        response.visualization = {
          engine: content.visualizationPayload.engine,
          config: content.visualizationPayload.config as Record<string, unknown>,
          data: content.visualizationPayload.data as Record<string, unknown>,
        };
      }
      // Chat payload
      if (content.chatPayload) {
        response.chat = {
          messages: (content.chatPayload.messages ?? []) as unknown as StoredChatMessage[],
          metadata: (content.chatPayload.metadata ?? {}) as Record<string, unknown>,
        };
      }

      // Shortcut payload. The target summary is what the viewer needs to
      // either redirect to the target or explain why it cannot.
      if (content.shortcutPayload) {
        const target = content.shortcutPayload.target;
        response.shortcut = {
          targetId: content.shortcutPayload.targetContentId,
          targetTitle: target?.title ?? null,
          targetContentType: target?.contentType ?? null,
          targetDeleted:
            content.shortcutPayload.targetContentId === null ||
            target?.deletedAt != null,
        };
      }

      // Populate the cache for the next read. Soft-deleted content is
      // skipped inside setCachedContent so a delete+re-fetch always wins.
      //
      // Shortcuts are deliberately never cached: their brokenness is derived
      // from ANOTHER row's deletedAt, which this cache has no way to observe.
      // Trashing or restoring a target would leave every shortcut aimed at it
      // serving a stale verdict until something else evicted the entry.
      if (content.contentType !== "shortcut") {
        setCachedContent(id, response);
      }

      return NextResponse.json({
        success: true,
        data: response,
      });
    } catch (error) {
      logger.error({
        event: "request:caught",
        summary: "GET caught — translated to 500",
        error,
      });
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "SERVER_ERROR",
            message: "Failed to fetch content",
          },
        },
        { status: 500 }
      );
    }
  });
}

// ============================================================
// PATCH /api/content/content/[id] - Update Content
// ============================================================

export async function PATCH(
  request: NextRequest,
  { params }: { params: Params }
) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const { id } = await params;
      const body = (await request.json()) as UpdateContentRequest;

      const userId = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => getRequestUserId(request),
      );

      const existing = await withSpan(
        { layer: "content", name: "payload" },
        { attrs: { content_id: id }, summary: id },
        async (span) => {
          await spanPayload(span, "incoming_body", body);
          const result = await prisma.contentNode.findUnique({
            where: { id },
            include: CONTENT_WITH_PAYLOADS,
          });
          if (result) {
            span
              .attr("kind", result.contentType)
              .summary(`${id} ${result.contentType}`);
            await spanPayload(span, "existing_content", result);
          } else {
            span.attr("found", false).summary(`${id} not found`);
          }
          return result;
        },
      );

      if (!existing) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Content not found",
            },
          },
          { status: 404 }
        );
      }

      const accessGranted = await withSpan(
        { layer: "content", name: "access" },
        { attrs: { content_id: id, require: "edit" } },
        async (span) => {
          try {
            await resolveContentAccess(prisma, {
              contentId: id,
              userId,
              require: "edit",
            });
            span.attr("granted", true);
            return true;
          } catch {
            span.attr("granted", false).summary("denied");
            return false;
          }
        },
      );

      if (!accessGranted) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "FORBIDDEN",
              message: "Access denied",
            },
          },
          { status: 403 }
        );
      }

      // ── Body-hash precondition (optional) ────────────────────────────────
      // App-level optimistic concurrency. Clients echo the bodyHash they last
      // saw via the CUSTOM `X-Body-Hash` header; we verify it matches the
      // current notePayload hash. Mismatch → 409 Conflict; client re-fetches.
      // Missing header → proceed (backwards compatible). Hash is computed on
      // the fly, so no schema migration is required.
      //
      // IMPORTANT: this is NOT the standard `If-Match` header. Vercel's edge
      // evaluates `If-Match` as an HTTP conditional precondition against the
      // response ETag and returns 412 *before the request reaches this
      // function* (our responses carry no matching ETag), so the check never
      // ran on production. A non-conditional custom header passes through.
      const ifMatch =
        request.headers.get("x-body-hash") ?? request.headers.get("if-match");
      if (ifMatch && existing.notePayload) {
        const currentHash = hashTiptap(existing.notePayload.tiptapJson);
        if (currentHash !== ifMatch.trim()) {
          logger.warn({
            layer: "content",
            event: "write:if_match_failed",
            summary: "If-Match precondition failed; refusing PATCH",
            attrs: {
              content_id: id,
              client_supplied_hash: ifMatch.trim().slice(0, 16),
              current_hash: currentHash.slice(0, 16),
              refused_via: "if_match",
            },
          });
          return NextResponse.json(
            {
              success: false,
              error: {
                code: "PRECONDITION_FAILED",
                message:
                  "Content has changed since you last loaded it. Re-fetch and re-apply your edits.",
              },
              meta: {
                reason: "if_match",
                currentBodyHash: currentHash,
                clientSuppliedHash: ifMatch.trim(),
              },
            },
            { status: 409 }
          );
        }
      }
      // ─────────────────────────────────────────────────────────────────────

      const {
        title,
        parentId,
        categoryId,
        isPublished,
        tiptapJson,
        markdown,
        html,
        code,
        language,
        customIcon,
        iconColor,
        displayOrder,
        url, // Phase 2: External link URL
        canonicalUrl,
        faviconUrl,
        readingStatus,
        description,
        resourceType,
        resourceRelationship,
        userIntent,
        preserveHtml,
        preservedHtmlSnapshot,
        captureMetadata,
        matchMetadata,
        viewMode, // Phase 2: Folder view mode
        sortMode, // Phase 2: Folder sort mode
        includeReferencedContent, // Phase 2: Folder referenced content
        viewPrefs, // Phase 2: Folder view preferences
        visualizationData, // Visualization payload data (engine-specific)
        chatMessages, // Chat payload messages
        chatMetadata, // Chat payload metadata
      } = body;

      // Prepare update data
      const updateData: Record<string, unknown> = {};

      if (title !== undefined) {
        if (!title || title.trim().length === 0) {
          return NextResponse.json(
            {
              success: false,
              error: {
                code: "VALIDATION_ERROR",
                message: "Title cannot be empty",
              },
            },
            { status: 400 }
          );
        }
        if (title.length > 255) {
          return NextResponse.json(
            {
              success: false,
              error: {
                code: "VALIDATION_ERROR",
                message: "Title must be 255 characters or less",
              },
            },
            { status: 400 }
          );
        }
        updateData.title = title;

        // Regenerate slug if title changed
        if (title !== existing.title) {
          updateData.slug = await generateUniqueSlug(title, userId, id);
        }
      }

      if (parentId !== undefined) {
        updateData.parentId = parentId;
      }
      if (categoryId !== undefined) {
        updateData.categoryId = categoryId;
      }
      if (isPublished !== undefined) {
        if (existing.ownerId !== userId) {
          return NextResponse.json(
            {
              success: false,
              error: {
                code: "FORBIDDEN",
                message: "Only the content owner can change public sharing",
              },
            },
            { status: 403 }
          );
        }
        updateData.isPublished = isPublished;
      }
      // Documents always show their own type icon (document-icons.ts, owner
      // D3b); clearing (null) is always allowed so a pre-rule icon can go.
      if (
        ((customIcon !== undefined && customIcon !== null) ||
          (iconColor !== undefined && iconColor !== null)) &&
        !supportsCustomIcon(existing)
      ) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: `A ${existing.contentType} always shows its own type icon; custom icons are for folders, notes, databases, chats, bookmarks, workflows and goals.`,
            },
          },
          { status: 400 }
        );
      }
      if (customIcon !== undefined) {
        updateData.customIcon = customIcon;
      }
      if (iconColor !== undefined) {
        updateData.iconColor = iconColor;
      }
      if (displayOrder !== undefined) {
        updateData.displayOrder = displayOrder;
      }

      // Anti-overwrite guard thresholds. Tuned to catch the editor-mount-race
      // class of bug where an empty / template document is auto-saved over
      // real content. Legitimate edits very rarely halve a substantial note
      // in one PATCH; the threshold trades a tiny false-positive rate for
      // strong data-loss prevention. Clients may opt out with `allowShrink:true`
      // on the body when the shrink is genuinely intentional (e.g. an explicit
      // "clear note" action).
      const SHRINK_REFUSE_RATIO = 0.5;       // < 0.5×  → refuse (422)
      const SHRINK_RISK_RATIO = 0.7;          // 0.5× ≤ ratio < 0.7× → log warning, allow
      const SHRINK_MIN_EXISTING_CHARS = 200;

      type WriteResult =
        | {
            kind: "ok";
            updated: Awaited<
              ReturnType<typeof prisma.contentNode.findUnique<{
                where: { id: string };
                include: typeof CONTENT_WITH_PAYLOADS;
              }>>
            >;
          }
        | {
            kind: "refused";
            reason: "shrink_guard";
            prevCharCount: number;
            newCharCount: number;
            shrinkRatio: number;
          };

      const writeResult: WriteResult = await withSpan(
        { layer: "content", name: "write" },
        { attrs: { content_id: id } },
        async (span) => {
          let writeCount = 0;

          // Update payload data (upsert: create NotePayload if it doesn't exist)
          if (tiptapJson || markdown) {
            const parsedJson: JSONContent = markdown
              ? markdownToTiptap(markdown)
              : (tiptapJson as JSONContent);
            const json = sanitizeTipTapJsonWithExtensions(
              parsedJson,
              getServerExtensions()
            ).json;
            // Conversion backup (owner, 2026-10-12): a markdown body is a
            // serializer-driven replace of the stored document. Keep what it
            // overwrites. JSON bodies are the editor's own saves — not kept.
            if (markdown && existing.notePayload?.tiptapJson) {
              await recordNoteHistory({
                contentId: id,
                changedBy: userId,
                snapshot: existing.notePayload.tiptapJson as JSONContent,
                source: "content-patch-markdown",
                mode: "replace",
                route: "payload",
              });
            }

            const searchText = extractSearchTextFromTipTap(json);
            const wordCount = searchText.split(/\s+/).filter(Boolean).length;
            const readingTime = Math.ceil(wordCount / 200);

            // ── Shrink-refusal guard ────────────────────────────────────────
            // Intent signals: either (a) the request explicitly opts out via
            // `allowShrink: true` (used by action handlers like "Clear note"),
            // or (b) the client tagged the write as user-initiated by passing
            // `userInitiated: true` after observing a recent input gesture.
            // Either signal counts as "human intent for this write" and lets
            // the shrink through. Bug-class writes (editor mount race,
            // background sync overwrites) have no preceding gesture and so
            // never carry these flags.
            //
            // Optional `secondsSinceInput` telemetry helps us judge whether
            // the recency window the client uses is calibrated correctly.
            const intentBody = body as {
              allowShrink?: boolean;
              userInitiated?: boolean;
              secondsSinceInput?: number;
            };
            const allowShrink = intentBody.allowShrink === true;
            const userInitiated = intentBody.userInitiated === true;
            const secondsSinceInput = typeof intentBody.secondsSinceInput === "number"
              ? intentBody.secondsSinceInput
              : null;
            const hasIntent = allowShrink || userInitiated;

            const prevSearchText = existing.notePayload?.searchText ?? "";
            const prevLen = prevSearchText.length;
            const newLen = searchText.length;
            const wouldTriggerShrinkRefuse =
              prevLen > SHRINK_MIN_EXISTING_CHARS &&
              newLen < prevLen * SHRINK_REFUSE_RATIO;

            if (wouldTriggerShrinkRefuse && !hasIntent) {
              const shrinkRatio = prevLen > 0 ? newLen / prevLen : 0;
              logger.warn({
                layer: "content",
                event: "write:overwrite_refused",
                summary: `refused PATCH that would shrink ${prevLen}→${newLen} chars`,
                attrs: {
                  content_id: id,
                  prev_char_count: prevLen,
                  new_char_count: newLen,
                  shrink_ratio: Number(shrinkRatio.toFixed(3)),
                  refused_via: "shrink_guard",
                },
              });
              span
                .attr("refused", true)
                .attr("refused_via", "shrink_guard")
                .attr("prev_char_count", prevLen)
                .attr("new_char_count", newLen)
                .summary(`refused: ${prevLen}→${newLen} chars (shrink_guard)`);
              return {
                kind: "refused" as const,
                reason: "shrink_guard" as const,
                prevCharCount: prevLen,
                newCharCount: newLen,
                shrinkRatio,
              };
            }

            // ── Shrink with user intent ────────────────────────────────────
            // The shrink WOULD have refused but the client provided an intent
            // signal. Allow the write and log the event so destructive saves
            // remain visible in trace history (and we can confirm the flag
            // is being set responsibly by clients in audits).
            if (wouldTriggerShrinkRefuse && hasIntent) {
              const ratio = newLen / prevLen;
              logger.warn({
                layer: "content",
                event: "write:shrink_with_user_intent",
                summary: `allowed shrink ${prevLen}→${newLen} chars (user intent)`,
                attrs: {
                  content_id: id,
                  prev_char_count: prevLen,
                  new_char_count: newLen,
                  shrink_ratio: Number(ratio.toFixed(3)),
                  via_user_initiated: userInitiated,
                  via_allow_shrink: allowShrink,
                  seconds_since_input: secondsSinceInput ?? -1,
                },
              });
              span
                .attr("shrink_with_user_intent", true)
                .attr("shrink_ratio", Number(ratio.toFixed(3)))
                .attr("user_initiated", userInitiated)
                .attr("allow_shrink", allowShrink);
            }

            // ── Sub-threshold risk detection ───────────────────────────────
            // Shrinks below the refuse cutoff but still substantial (between
            // 50% and 70% of the previous size) get an informational warn
            // event. We allow the write but leave a forensic breadcrumb so
            // future incidents that *almost* trip the refusal threshold are
            // visible in trace history without needing user reports.
            if (
              prevLen > SHRINK_MIN_EXISTING_CHARS &&
              newLen < prevLen * SHRINK_RISK_RATIO &&
              newLen >= prevLen * SHRINK_REFUSE_RATIO
            ) {
              const ratio = newLen / prevLen;
              logger.warn({
                layer: "content",
                event: "write:overwrite_risk_detected",
                summary: `substantial shrink ${prevLen}→${newLen} chars allowed (below refuse threshold)`,
                attrs: {
                  content_id: id,
                  prev_char_count: prevLen,
                  new_char_count: newLen,
                  shrink_ratio: Number(ratio.toFixed(3)),
                  refuse_threshold: SHRINK_REFUSE_RATIO,
                  risk_threshold: SHRINK_RISK_RATIO,
                },
              });
              span
                .attr("shrink_risk_detected", true)
                .attr("shrink_ratio", Number(ratio.toFixed(3)));
            }
            // ────────────────────────────────────────────────────────────────

            // A solo editor's Y state (SaveMeta.collaborationUpdate). Merged
            // into the stored copy BEFORE the payload is written, and the
            // payload stamped only when it merged: no load can then find the
            // payload ahead of the stored copy in between, which is what made
            // the server catch up with its own items and a joining
            // collaborator see the edit twice (collaboration/lineage.ts).
            // Never fails the save — at worst the copy reaches the server
            // when the editor connects.
            let mirrorStampedAt: string | null = null;
            const pushedCopy = (body as { collaborationUpdate?: unknown }).collaborationUpdate;
            if (existing.notePayload && typeof pushedCopy === "string" && pushedCopy.length > 0) {
              try {
                const outcome = await mergeSoloCollaborationCopy(
                  prisma,
                  id,
                  Buffer.from(pushedCopy, "base64")
                );
                span.attr("collab_copy_merge", outcome);
                if (outcome === "merged") {
                  mirrorStampedAt = new Date().toISOString();
                } else if (outcome === "rival") {
                  logger.warn({
                    layer: "content",
                    event: "write:collab_copy_rival",
                    summary: "solo editor's Y copy is of another lineage — not merged",
                    attrs: { content_id: id },
                  });
                }
              } catch (error) {
                logger.warn({
                  layer: "content",
                  event: "write:collab_copy_merge_failed",
                  summary: "could not merge the solo editor's Y copy — saving the payload anyway",
                  attrs: { content_id: id },
                  error,
                });
              }
            }

            // MERGE over existing metadata — this path only owns the
            // derived-stats keys; replacing wholesale wiped charter marks
            // and other durable metadata (same bug family as the collab
            // store hook, fixed 2026-09-04).
            const existingNotePayload = await prisma.notePayload.findUnique({
              where: { contentId: id },
              select: { metadata: true },
            });
            const priorNoteMeta =
              existingNotePayload?.metadata &&
              typeof existingNotePayload.metadata === "object"
                ? (existingNotePayload.metadata as Record<string, unknown>)
                : {};
            await prisma.notePayload.upsert({
              where: { contentId: id },
              update: {
                tiptapJson: json,
                searchText,
                metadata: {
                  ...priorNoteMeta,
                  wordCount,
                  characterCount: searchText.length,
                  readingTime,
                  ...(mirrorStampedAt && { collaborationSnapshotAt: mirrorStampedAt }),
                },
              },
              create: {
                contentId: id,
                tiptapJson: json,
                searchText,
                metadata: {
                  wordCount,
                  characterCount: searchText.length,
                  readingTime,
                },
              },
            });
            writeCount++;
            span.attr("note_word_count", wordCount);

            // M6: Extract and sync tags from content
            await syncContentTags(id, json, userId);

            // Sprint 37: Sync image references (ContentLink with linkType "image-ref")
            await syncImageReferences(id, json, userId);

            // Window-ref edges (Reference Drawer window rows) — REST fallback
            // path; the collaboration store hook covers Y.js-first saves.
            await syncWindowReferences(prisma, id, json);

            await syncPersonMentions(id, json, userId);
          }

          if (existing.htmlPayload && html !== undefined) {
            const searchText = extractSearchTextFromHtml(html);

            await prisma.htmlPayload.update({
              where: { contentId: id },
              data: {
                html,
                searchText,
              },
            });
            writeCount++;
          }

          if (existing.codePayload && code !== undefined) {
            const lang = language || existing.codePayload.language;
            const searchText = extractSearchTextFromCode(code, lang);

            await prisma.codePayload.update({
              where: { contentId: id },
              data: {
                code,
                language: lang,
                searchText,
              },
            });
            writeCount++;
          }

          // Phase 2: Update external link metadata
          if (
            existing.externalPayload &&
            (
              url !== undefined ||
              canonicalUrl !== undefined ||
              faviconUrl !== undefined ||
              readingStatus !== undefined ||
              description !== undefined ||
              resourceType !== undefined ||
              resourceRelationship !== undefined ||
              userIntent !== undefined ||
              preserveHtml !== undefined ||
              preservedHtmlSnapshot !== undefined ||
              captureMetadata !== undefined ||
              matchMetadata !== undefined
            )
          ) {
            const resolvedUrl = url ?? existing.externalPayload.url;
            const normalizedUrl = normalizeUrl(resolvedUrl);
            const resolvedCanonicalUrl =
              canonicalUrl !== undefined
                ? canonicalUrl
                  ? normalizeUrl(canonicalUrl)
                  : null
                : existing.externalPayload.canonicalUrl ?? normalizedUrl;
            const domainParts = getExternalDomainParts(
              resolvedCanonicalUrl || normalizedUrl
            );
            await prisma.externalPayload.update({
              where: { contentId: id },
              data: {
                url: resolvedUrl,
                normalizedUrl,
                canonicalUrl: resolvedCanonicalUrl,
                readingStatus: readingStatus || existing.externalPayload.readingStatus,
                description:
                  description !== undefined
                    ? description?.trim() || null
                    : existing.externalPayload.description,
                resourceType:
                  resourceType !== undefined
                    ? resourceType?.trim() || null
                    : existing.externalPayload.resourceType,
                resourceRelationship:
                  resourceRelationship !== undefined
                    ? resourceRelationship?.trim() || null
                    : existing.externalPayload.resourceRelationship,
                userIntent:
                  userIntent !== undefined
                    ? userIntent?.trim() || null
                    : existing.externalPayload.userIntent,
                sourceDomain: domainParts.domain,
                sourceHostname: domainParts.hostname,
                faviconUrl:
                  faviconUrl !== undefined ? faviconUrl : existing.externalPayload.faviconUrl,
                preserveHtml:
                  preserveHtml !== undefined
                    ? preserveHtml
                    : existing.externalPayload.preserveHtml,
                preservedHtmlSnapshot:
                  preservedHtmlSnapshot !== undefined
                    ? (preservedHtmlSnapshot as Prisma.InputJsonValue)
                    : existing.externalPayload.preservedHtmlSnapshot,
                preservedHtmlCapturedAt:
                  preserveHtml && preservedHtmlSnapshot ? new Date() : undefined,
                captureMetadata:
                  captureMetadata !== undefined
                    ? (captureMetadata as Prisma.InputJsonValue)
                    : existing.externalPayload.captureMetadata,
                matchMetadata:
                  matchMetadata !== undefined
                    ? (matchMetadata as Prisma.InputJsonValue)
                    : existing.externalPayload.matchMetadata,
                subtype:
                  preserveHtml !== undefined
                    ? preserveHtml
                      ? "preserved-html"
                      : "website"
                    : undefined,
              },
            });

            await ensureWebResourceForExternalContent(userId, {
              contentId: id,
              url: resolvedUrl,
              canonicalUrl: resolvedCanonicalUrl,
              title: (typeof title === "string" ? title.trim() : "") || existing.title,
              faviconUrl:
                faviconUrl !== undefined ? faviconUrl : existing.externalPayload.faviconUrl,
            });
            writeCount++;
          }

          // Phase 2: Update folder payload
          if (existing.folderPayload) {
            const folderUpdateData: Record<string, unknown> = {};

            if (viewMode !== undefined) {
              folderUpdateData.viewMode = viewMode;
            }
            if (sortMode !== undefined) {
              folderUpdateData.sortMode = sortMode;
            }
            if (includeReferencedContent !== undefined) {
              folderUpdateData.includeReferencedContent = includeReferencedContent;
            }
            if (viewPrefs !== undefined) {
              folderUpdateData.viewPrefs = viewPrefs;
            }

            if (Object.keys(folderUpdateData).length > 0) {
              await prisma.folderPayload.update({
                where: { contentId: id },
                data: folderUpdateData,
              });
              writeCount++;
            }
          }

          // Update visualization payload
          if (existing.visualizationPayload && visualizationData !== undefined) {
            await prisma.visualizationPayload.update({
              where: { contentId: id },
              data: {
                data: visualizationData as Prisma.InputJsonValue, // Cast to any for JSON type compatibility
                updatedAt: new Date(),
              },
            });
            writeCount++;
          }

          // Update chat payload (upsert: create if it doesn't exist)
          if (chatMessages !== undefined || chatMetadata !== undefined) {
            await prisma.chatPayload.upsert({
              where: { contentId: id },
              update: {
                ...(chatMessages !== undefined && { messages: chatMessages as unknown as Prisma.InputJsonValue }),
                ...(chatMetadata !== undefined && { metadata: chatMetadata as Prisma.InputJsonValue }),
              },
              create: {
                contentId: id,
                messages: (chatMessages ?? []) as unknown as Prisma.InputJsonValue,
                metadata: (chatMetadata ?? {}) as Prisma.InputJsonValue,
              },
            });
            writeCount++;
          }

          // Update content node only when top-level metadata actually changed.
          // Pure payload saves should not bump ContentNode.updatedAt, because that
          // timestamp is too coarse for worklog-style activity summaries.
          const result =
            Object.keys(updateData).length > 0
              ? await prisma.contentNode.update({
                  where: { id },
                  data: updateData,
                  include: CONTENT_WITH_PAYLOADS,
                })
              : await prisma.contentNode.findUnique({
                  where: { id },
                  include: CONTENT_WITH_PAYLOADS,
                });

          if (Object.keys(updateData).length > 0) writeCount++;
          span.attr("writes", writeCount).summary(`${writeCount} writes`);
          return { kind: "ok" as const, updated: result };
        },
      );

      // Anti-overwrite guard hit: refuse the PATCH and tell the client what
      // would have happened. Client can retry with `allowShrink:true` if the
      // shrink is genuinely intentional.
      if (writeResult.kind === "refused") {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "OVERWRITE_REFUSED",
              message: `Refusing to overwrite ${writeResult.prevCharCount}-char content with ${writeResult.newCharCount}-char body. Override by passing userInitiated:true (recent user gesture detected) or allowShrink:true (explicit destructive action) on the body.`,
            },
            meta: {
              reason: writeResult.reason,
              prevCharCount: writeResult.prevCharCount,
              newCharCount: writeResult.newCharCount,
              shrinkRatio: writeResult.shrinkRatio,
            },
          },
          { status: 422 }
        );
      }

      const updated = writeResult.updated;

      if (!updated) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Content not found",
            },
          },
          { status: 404 }
        );
      }

      // If this is a file with Google Drive integration, rename the Google Drive file
      if (title && title !== existing.title && existing.filePayload) {
        // Narrow shape for Google Drive integration metadata stored under
        // storageMetadata.externalProviders.googleDrive.
        const metadata = existing.filePayload.storageMetadata as {
          externalProviders?: { googleDrive?: { fileId?: string } };
        } | null;
        const googleDriveFileId = metadata?.externalProviders?.googleDrive?.fileId;

        if (googleDriveFileId) {
          await withSpan(
            { layer: "external", name: "google_drive_rename" },
            {
              attrs: { content_id: id, file_id: googleDriveFileId },
              summary: "rename via Google Drive",
            },
            async (span) => {
              try {
                // Call Google Drive rename API
                const renameResponse = await fetch(
                  `${request.nextUrl.origin}/api/google-drive/rename`,
                  {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      // Forward cookies for authentication
                      cookie: request.headers.get("cookie") || "",
                    },
                    body: JSON.stringify({
                      fileId: googleDriveFileId,
                      newFileName: title,
                      contentId: id,
                    }),
                  }
                );

                span.attr("status", renameResponse.status);
                if (!renameResponse.ok) {
                  // External API error envelope can contain path strings — log
                  // the code/status but not the raw error object body.
                  span.attr("ok", false).summary("rename failed (non-fatal)");
                  logger.warn({
                    event: "rename:failed",
                    summary: `status ${renameResponse.status}`,
                    attrs: { status: renameResponse.status },
                  });
                  // Don't fail the entire request if Google Drive rename fails.
                  // The local file is already renamed successfully.
                } else {
                  span.attr("ok", true).summary("renamed");
                }
              } catch (error) {
                // Don't fail the entire request — log the error and continue.
                // The local file is already renamed successfully.
                logger.warn({
                  event: "rename:exception",
                  summary: "Google Drive rename threw (non-fatal)",
                  error,
                });
                span.attr("ok", false).summary("rename threw (non-fatal)");
              }
            },
          );
        }
      }

      // Chat-content title cascade. A chat lives in TWO tables: ContentNode
      // (what the file tree / tab read) and Conversation (what ChatViewer
      // reads via useConversationBinding). Renaming from the file tree only
      // touched ContentNode.title, leaving the conversation header showing
      // the stale name. Mirror the title to the backing Conversation when
      // it really changed, then publish `conversation.updated` so any open
      // ChatViewer instance refreshes via SSE. Best-effort: a sync failure
      // does not undo the successful content update.
      // Two-way title sync for promoted rows (owner report, 2026-08-28):
      // a page rename from ANY surface — tree, tab, the AI's rename tool —
      // flows back into the row's primary cell, mirroring the cell→node
      // direction writeCells already handles. Best-effort, same stance as
      // the Conversation mirror below; the grid's poller picks the cell
      // change up within one tick.
      if (title !== undefined && title !== existing.title) {
        try {
          const { syncNodeTitleToRow } = await import(
            "@/lib/domain/data/server/promotion"
          );
          await syncNodeTitleToRow(id, updated.title);
        } catch (error) {
          logger.warn({
            layer: "route",
            event: "content.rename.row_sync_failed",
            summary: `failed to mirror title into promoted row cell for ${id}`,
            attrs: { content_id: id },
            error,
          });
        }
      }

      if (
        title !== undefined &&
        title !== existing.title &&
        existing.contentType === "chat"
      ) {
        try {
          const backing = await prisma.conversation.findFirst({
            where: {
              archivedToContentNodeId: id,
              ownerId: userId,
              deletedAt: null,
            },
            select: { id: true },
          });
          if (backing) {
            await prisma.conversation.update({
              where: { id: backing.id },
              data: { title: updated.title },
            });
            publishConversationEvent(userId, {
              type: "conversation.updated",
              conversationId: backing.id,
              title: updated.title,
              at: new Date().toISOString(),
            });
          }
        } catch (error) {
          logger.warn({
            layer: "route",
            event: "content.rename.conversation_sync_failed",
            summary: `failed to mirror title to backing Conversation for ${id}`,
            attrs: { content_id: id },
            error,
          });
        }
      }

      // Folder Studio auto-context: flag this node + its ancestor chain for
      // the refresh engine. Unconditional on successful PATCH — over-marking
      // is cheap (an indexed bit write) and output-hash damping stops
      // meaning-free changes from cascading or respending.
      //
      // The piggyback ripple rides the same hook: the user's own editing
      // traffic opportunistically drains OTHER settled dirty work (throttled,
      // one cheap indexed pre-check when idle) — serverless can't hold a
      // debounce timer, so presence powers the cascade instead.
      after(async () => {
        await markContextDirty([id]);
        await maybeRippleFromEdit(userId);
      });

      // Format response
      const response: ContentDetailResponse = {
        id: updated.id,
        ownerId: updated.ownerId,
        title: updated.title,
        slug: updated.slug,
        parentId: updated.parentId,
        categoryId: updated.categoryId,
        displayOrder: updated.displayOrder,
        isPublished: updated.isPublished,
        customIcon: updated.customIcon,
        iconColor: updated.iconColor,
        contentType: updated.contentType,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        deletedAt: updated.deletedAt,
      };

      // Include payload data
      if (updated.folderPayload) {
        response.folder = {
          viewMode: updated.folderPayload.viewMode,
          sortMode: updated.folderPayload.sortMode,
          viewPrefs: updated.folderPayload.viewPrefs as Record<string, unknown>,
          includeReferencedContent: updated.folderPayload.includeReferencedContent,
        };
      }
      if (updated.notePayload) {
        response.note = {
          tiptapJson: updated.notePayload.tiptapJson as Record<string, unknown>,
          searchText: updated.notePayload.searchText,
          metadata: updated.notePayload.metadata as Record<string, unknown>,
          // Post-write hash so the client can update its `If-Match` baseline
          // immediately without needing another GET roundtrip.
          bodyHash: hashTiptap(updated.notePayload.tiptapJson),
        };
      }
      if (updated.htmlPayload) {
        response.html = {
          html: updated.htmlPayload.html,
          isTemplate: updated.htmlPayload.isTemplate,
          templateSchema: updated.htmlPayload.templateSchema as Record<string, unknown>,
          templateMetadata: updated.htmlPayload.templateMetadata as Record<string, unknown>,
          renderMode: updated.htmlPayload.renderMode,
          templateEngine: updated.htmlPayload.templateEngine,
        };
      }
      if (updated.codePayload) {
        response.code = {
          code: updated.codePayload.code,
          language: updated.codePayload.language,
          metadata: updated.codePayload.metadata as Record<string, unknown>,
        };
      }
      if (updated.externalPayload) {
        response.external = formatExternalResponse(updated.externalPayload);
      }
      if (updated.chatPayload) {
        response.chat = {
          messages: (updated.chatPayload.messages ?? []) as unknown as StoredChatMessage[],
          metadata: (updated.chatPayload.metadata ?? {}) as Record<string, unknown>,
        };
      }

      // Invalidate the local cache so subsequent GETs see the fresh state.
      // Other process instances catch up via the cache's TTL. Order: AFTER
      // the DB write commits so a concurrent reader on this instance can't
      // re-populate the cache from stale data between invalidate and write.
      invalidateCachedContent(id);

      return NextResponse.json({
        success: true,
        data: response,
      });
    } catch (error) {
      logger.error({
        event: "request:caught",
        summary: "PATCH caught — translated to 500",
        error,
      });
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "SERVER_ERROR",
            message: "Failed to update content",
          },
        },
        { status: 500 }
      );
    }
  });
}

// ============================================================
// DELETE /api/content/content/[id] - Delete Content (Soft Delete)
// ============================================================

export async function DELETE(
  request: NextRequest,
  { params }: { params: Params }
) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const { id } = await params;

      const session = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => requireAuth(),
      );

      const existing = await withSpan(
        { layer: "content", name: "payload" },
        { attrs: { content_id: id }, summary: id },
        async (span) => {
          const result = await prisma.contentNode.findUnique({
            where: { id },
            include: {
              children: {
                select: { id: true },
              },
            },
          });
          if (result) {
            span
              .attr("kind", result.contentType)
              .attr("has_children", result.children.length > 0)
              .summary(`${id} ${result.contentType}`);
          } else {
            span.attr("found", false).summary(`${id} not found`);
          }
          return result;
        },
      );

      if (!existing) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Content not found",
            },
          },
          { status: 404 }
        );
      }

      // Check ownership
      if (existing.ownerId !== session.user.id) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "FORBIDDEN",
              message: "Access denied",
            },
          },
          { status: 403 }
        );
      }

      // Soft delete (move to trash)
      const now = new Date();
      const scheduledDeletion = new Date(
        now.getTime() + 30 * 24 * 60 * 60 * 1000
      ); // 30 days

      await withSpan(
        { layer: "content", name: "soft_delete" },
        { attrs: { content_id: id }, summary: "trash + 30d schedule" },
        async () => {
          await prisma.$transaction([
            // Mark as deleted
            prisma.contentNode.update({
              where: { id },
              data: {
                deletedAt: now,
                deletedBy: session.user.id,
              },
            }),

            // Trash bin entry — upsert, not create: contentId is unique and a
            // delete→restore→delete cycle used to leave the old row behind,
            // making every re-delete 500 on the constraint ("undeletable"
            // content whose delete silently did nothing).
            prisma.trashBin.upsert({
              where: { contentId: id },
              create: {
                contentId: id,
                deletedBy: session.user.id,
                scheduledDeletion,
                contentSnapshot: {
                  title: existing.title,
                  slug: existing.slug,
                  parentId: existing.parentId,
                  hasChildren: existing.children.length > 0,
                },
              },
              update: {
                deletedBy: session.user.id,
                deletedAt: now,
                scheduledDeletion,
                contentSnapshot: {
                  title: existing.title,
                  slug: existing.slug,
                  parentId: existing.parentId,
                  hasChildren: existing.children.length > 0,
                },
              },
            }),
          ]);
        },
      );

      // What it holds goes to the trash WITH it, at the same instant
      // (lib/features/trash/subtree.ts). Leaving children live made them
      // unreachable in the tree yet still found by search, MCP and AI reads,
      // and blocked the nightly purge on the parent→child FK. Restore brings
      // back exactly this instant's rows.
      const trashedWith = await withSpan(
        { layer: "content", name: "trash_descendants" },
        { attrs: { content_id: id } },
        async (span) => {
          const ids = await trashDescendants(id, session.user.id, now);
          span.attr("count", ids.length).summary(`${ids.length} descendants`);
          return ids;
        },
      );
      for (const childId of trashedWith) invalidateCachedContent(childId);

      // Drop the cache entry so the next GET observes the soft-delete
      // instead of returning a stale cached copy. The setCachedContent
      // guard for deletedAt prevents re-population from in-flight reads.
      invalidateCachedContent(id);

      // WS6 (Chat Outputs & References): cascade the delete down the ownership
      // chain — a deleted node's owned side chats (and the outputs those chats
      // generated) go with it, and each chat's Conversation is soft-deleted
      // too. Realizes "deleting the content deletes the side chat, and
      // deleting the side chat removes its referenced content." Best-effort —
      // a cascade hiccup must never fail the primary delete.
      try {
        await cascadeOwnedDeletes(id, session.user.id, now);
        if (existing.contentType === "chat") {
          const conv = await prisma.conversation.findFirst({
            where: {
              archivedToContentNodeId: id,
              ownerId: session.user.id,
              deletedAt: null,
            },
            select: { id: true },
          });
          if (conv) {
            await softDeleteConversation(session.user.id, conv.id).catch(
              () => null,
            );
          }
        }
      } catch (error) {
        logger.warn({
          layer: "route",
          event: "content.delete.cascade_failed",
          summary: `WS6 owned-delete cascade failed for ${id}`,
          error,
        });
      }

      // Folder Studio auto-context: removal changes the parent's roll-up
      // inputs. The deleted node's own metadata row is ignored by the
      // refresh engine (scope queries filter deletedAt).
      after(() => markContextDirty([existing.parentId]));

      // Scrub the node from every workspace's saved pane state + assignments.
      // Stored paneState isn't touched by the soft delete, so without this the
      // workspace snapshot restore resurrects the deleted node's tab in the
      // main panel (and the tab renders as if the content were never deleted).
      try {
        const { removeContentFromWorkspaces } = await import(
          "@/extensions/workplaces/server/service"
        );
        await removeContentFromWorkspaces(session.user.id, id);
      } catch (error) {
        logger.warn({
          layer: "route",
          event: "content.delete.workspace_scrub_failed",
          summary: `failed to scrub ${id} from workspaces`,
          attrs: { content_id: id },
          error,
        });
      }

      // n8n Flows own an engine-side workflow whose production webhook stays
      // live otherwise. Trash = deactivate (restore reactivates; purge tears
      // down fully in lib/features/trash). Best-effort — n8n being down must
      // not block the delete.
      if (existing.contentType === "workflow") {
        try {
          const { deactivateN8nFlowForContent } = await import(
            "@/extensions/workflows/server/engines/n8n/teardown"
          );
          await deactivateN8nFlowForContent(id);
        } catch (error) {
          logger.warn({
            layer: "route",
            event: "content.delete.n8n_deactivate_failed",
            summary: `failed to deactivate n8n workflow for ${id}`,
            attrs: { content_id: id },
            error,
          });
        }
      }

      // Chat nodes are Conversation-backed (ContentNode = shell,
      // Conversation = live data). Deleting the node deletes the chat, so
      // cascade the soft-delete to the backing Conversation — otherwise it
      // lingers in sidebar tabs and the picker. softDeleteConversation also
      // publishes the `conversation.deleted` SSE so open surfaces drop it
      // live.
      if (existing.contentType === "chat") {
        const backing = await prisma.conversation.findFirst({
          where: {
            archivedToContentNodeId: id,
            ownerId: session.user.id,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (backing) {
          await softDeleteConversation(session.user.id, backing.id).catch(
            () => {
              /* best-effort cascade — node delete already succeeded */
            },
          );
        }
      }

      // Cascade generated/referenced media. When a source node is trashed,
      // soft-delete the referenced media it OWNED (generated from it) or
      // EMBEDDED — but only when that media has no other LIVE reference, so a
      // generated image/clip reused in another note or card survives. The
      // source was soft-deleted above, so its own edges no longer count.
      try {
        const [ownedEmbeds, embeddedLinks] = await Promise.all([
          prisma.contentNode.findMany({
            where: { ownedByNoteId: id, role: "referenced", deletedAt: null },
            select: { id: true },
          }),
          prisma.contentLink.findMany({
            where: {
              sourceId: id,
              linkType: { in: ["image-ref", "audio-ref"] },
            },
            select: { targetId: true },
          }),
        ]);
        const candidateIds = new Set<string>([
          ...ownedEmbeds.map((n) => n.id),
          ...embeddedLinks.map((l) => l.targetId),
        ]);
        for (const targetId of candidateIds) {
          await softDeleteIfOrphaned(targetId, session.user.id);
        }
      } catch (cascadeError) {
        logger.warn({
          event: "content.delete.media_cascade_failed",
          summary:
            "generated-media cascade failed (node soft-delete already done)",
          error: cascadeError,
        });
      }

      return NextResponse.json({
        success: true,
        data: {
          id,
          deletedAt: now,
          scheduledDeletion,
          message:
            "Content moved to trash. Will be permanently deleted in 30 days.",
        },
      });
    } catch (error) {
      logger.error({
        event: "request:caught",
        summary: "DELETE caught — translated to 500",
        error,
      });
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "SERVER_ERROR",
            message: "Failed to delete content",
          },
        },
        { status: 500 }
      );
    }
  });
}

/**
 * WS6 (Chat Outputs & References) owned-delete cascade.
 *
 * Breadth-first soft-delete down the `ownedByNoteId` ownership chain from a
 * just-deleted root: its owned side chats, then those chats' generated
 * outputs, etc. Each `chat` node's linked Conversation is soft-deleted too.
 * Depth is shallow in practice (content → side chat → outputs) and bounded to
 * guard against pathological cycles. Only touches EXPLICITLY-owned content
 * (`ownedByNoteId` set) — embedded media (owned via the ContentLink embed
 * graph, no `ownedByNoteId`) is out of scope and handled by its own lifecycle.
 */
async function cascadeOwnedDeletes(
  rootId: string,
  userId: string,
  now: Date,
): Promise<void> {
  let frontier = [rootId];
  const seen = new Set<string>([rootId]);
  for (let depth = 0; depth < 5 && frontier.length > 0; depth++) {
    const owned = await prisma.contentNode.findMany({
      where: {
        ownedByNoteId: { in: frontier },
        ownerId: userId,
        deletedAt: null,
      },
      select: { id: true, contentType: true },
    });
    const fresh = owned.filter((o) => !seen.has(o.id));
    if (fresh.length === 0) break;
    const ids = fresh.map((o) => o.id);
    for (const id of ids) seen.add(id);

    await prisma.contentNode.updateMany({
      where: { id: { in: ids } },
      data: { deletedAt: now, deletedBy: userId },
    });

    const chatIds = fresh
      .filter((o) => o.contentType === "chat")
      .map((o) => o.id);
    if (chatIds.length > 0) {
      const convs = await prisma.conversation.findMany({
        where: {
          archivedToContentNodeId: { in: chatIds },
          ownerId: userId,
          deletedAt: null,
        },
        select: { id: true },
      });
      for (const conv of convs) {
        await softDeleteConversation(userId, conv.id).catch(() => null);
      }
    }

    frontier = ids;
  }
}

// syncContentTags extracted to lib/domain/content/tag-sync.ts for reuse by import service
