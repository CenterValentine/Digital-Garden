/**
 * Content API - List & Create
 *
 * GET  /api/content/content - List content items
 * POST /api/content/content - Create content (note, folder, HTML, code)
 */

import { NextRequest, NextResponse } from "next/server";
import { displayOrderForTop } from "@/lib/domain/content/sibling-order";
import { placeExistingRow } from "@/lib/domain/content/sibling-slot";
import { after } from "next/server";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";
import { prisma } from "@/lib/database/client";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import {
  generateUniqueSlug,
  extractSearchTextFromTipTap,
  extractSearchTextFromHtml,
  extractSearchTextFromCode,
  markdownToTiptap,
  CONTENT_WITH_PAYLOADS,
} from "@/lib/domain/content";
import { normalizeUrl } from "@/lib/domain/content/external-validation";
import type { JSONContent } from "@tiptap/core";
import { getServerExtensions } from "@/lib/domain/editor/extensions-server";
import { instantiateTemplateContent } from "@/lib/domain/editor/template-instantiation";
import { sanitizeTipTapJsonWithExtensions } from "@/lib/domain/editor/unsupported-content";
import type { ContentType, Prisma } from "@/lib/database/generated/prisma";
import { ensureWebResourceForExternalContent } from "@/lib/domain/browser-extension";
import type {
  ContentWhereInput,
  ContentListItem,
  CreatePayloadData,
  CreateContentRequest,
  ContentDetailResponse,
} from "@/lib/domain/content/api-types";
import type { StoredChatMessage } from "@/lib/domain/ai/types";
import { logger, withRouteTrace, withSpan } from "@/lib/core/logger";

const ROUTE_PATH = "/api/content/content";

/** Permissive UUID v1-v5 — see create-document/route.ts for the rationale. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
// GET /api/content/content - List Content
// ============================================================

export async function GET(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
  try {
    const session = await withSpan(
      { layer: "auth", name: "session" },
      { summary: "session lookup" },
      async () => requireAuth(),
    );

    // Parse query parameters
    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") || "all";
    const parentId = searchParams.get("parentId");
    const personId = searchParams.get("personId");
    const peopleGroupId = searchParams.get("peopleGroupId");
    const search = searchParams.get("search");
    const tags = searchParams.get("tags"); // M6: Tag filter
    const includeDeleted = searchParams.get("includeDeleted") === "true";
    const limit = Math.min(
      Number.parseInt(searchParams.get("limit") || "100"),
      500
    );
    const offset = Number.parseInt(searchParams.get("offset") || "0");
    const sortBy = searchParams.get("sortBy") || "title";
    const sortOrder = searchParams.get("sortOrder") || "asc";

    // Build where clause
    const whereClause: ContentWhereInput = {
      ownerId: session.user.id,
    };

    if (!includeDeleted) {
      whereClause.deletedAt = null;
    }

    if (parentId !== null) {
      whereClause.parentId = parentId === "null" ? null : parentId;
    }

    if (personId) {
      whereClause.personId = personId;
    }

    if (peopleGroupId) {
      whereClause.peopleGroupId = peopleGroupId;
    }

    // Type filtering (by contentType field)
    if (type !== "all") {
      whereClause.contentType = type as ContentType;
    }

    // Search filtering. Body-text conditions are hoisted so the two-phase
    // relevance fetch below can reuse them without the title arm.
    const bodySearchOr: NonNullable<ContentWhereInput["OR"]> = search
      ? [
          {
            notePayload: {
              searchText: { contains: search, mode: "insensitive" },
            },
          },
          {
            htmlPayload: {
              searchText: { contains: search, mode: "insensitive" },
            },
          },
          {
            codePayload: {
              searchText: { contains: search, mode: "insensitive" },
            },
          },
        ]
      : [];
    if (search) {
      whereClause.OR = [
        { title: { contains: search, mode: "insensitive" } },
        ...bodySearchOr,
      ];
    }

    // M6: Tag filtering
    if (tags) {
      const tagSlugs = tags.split(",").map((t) => t.trim().toLowerCase());
      if (tagSlugs.length > 0) {
        whereClause.contentTags = {
          some: {
            tag: {
              slug: {
                in: tagSlugs,
              },
            },
          },
        };
      }
    }

    // Shared include for both fetch phases.
    const listInclude = {
      folderPayload: {
        select: {
          viewMode: true,
          sortMode: true,
          includeReferencedContent: true,
        },
      },
      notePayload: {
        select: {
          metadata: true,
          searchText: true, // Include for search excerpts
        },
      },
      filePayload: {
        select: {
          fileName: true,
          mimeType: true,
          fileSize: true,
          uploadStatus: true,
          storageUrl: true,
          thumbnailUrl: true,
          width: true,
          height: true,
        },
      },
      htmlPayload: {
        select: {
          isTemplate: true,
          searchText: true, // Include for search excerpts
        },
      },
      codePayload: {
        select: {
          language: true,
          searchText: true, // Include for search excerpts
        },
      },
      chatPayload: {
        select: {
          messages: true,
        },
      },
      _count: {
        select: {
          children: true,
        },
      },
    };

    const fetchPage = (where: ContentWhereInput, take: number, skip = 0) =>
      prisma.contentNode.findMany({
        where,
        include: listInclude,
        orderBy: { [sortBy]: sortOrder },
        take,
        skip,
      });

    // Query content.
    //
    // Relevance-ranked search (owner report 2026-09-02): the search OR-clause
    // matches body text too, but ordering stayed alphabetical — so a short
    // query like "Test" let date-titled notes whose CONTENT merely contains
    // the word fill the whole page before the note literally NAMED "Test"
    // appeared (digits sort before letters). Every name-picker on this route
    // (@mention, Move) truncated exact matches away. With `search`, title
    // matches come first (exact > prefix > contains, stable within the
    // requested sort), body-only matches fill the remainder. Offset
    // pagination keeps the legacy single-query path (pickers don't paginate).
    let items: Awaited<ReturnType<typeof fetchPage>>;
    let total: number;
    if (search && offset === 0) {
      // Each tier is its OWN query — an in-memory re-sort of one truncated
      // alphabetical page re-creates the bug (owner caught it live: with >8
      // title-contains matches, "Test" fell outside the fetched page before
      // the sort ever saw it).
      const { OR: _searchOr, ...baseWhere } = whereClause;
      const insensitive = "insensitive" as const;
      const collected: Awaited<ReturnType<typeof fetchPage>> = [];
      const notSeen = () => ({ notIn: collected.map((i) => i.id) });

      // Tier 1: exact title match.
      collected.push(
        ...(await fetchPage(
          { ...baseWhere, title: { equals: search, mode: insensitive } },
          limit,
        )),
      );
      // Tier 2: title prefix.
      if (collected.length < limit) {
        collected.push(
          ...(await fetchPage(
            {
              ...baseWhere,
              id: notSeen(),
              title: { startsWith: search, mode: insensitive },
            },
            limit - collected.length,
          )),
        );
      }
      // Tier 3: title contains.
      if (collected.length < limit) {
        collected.push(
          ...(await fetchPage(
            {
              ...baseWhere,
              id: notSeen(),
              title: { contains: search, mode: insensitive },
            },
            limit - collected.length,
          )),
        );
      }
      // Tier 4: body-only matches fill the remainder.
      if (collected.length < limit) {
        collected.push(
          ...(await fetchPage(
            { ...baseWhere, id: notSeen(), OR: bodySearchOr },
            limit - collected.length,
          )),
        );
      }

      items = collected;
      total = await prisma.contentNode.count({ where: whereClause });
    } else {
      [items, total] = await Promise.all([
        fetchPage(whereClause, limit, offset),
        prisma.contentNode.count({ where: whereClause }),
      ]);
    }

    // Format response
    const formattedItems: ContentListItem[] = items.map((item) => {
      const formatted: ContentListItem = {
        id: item.id,
        ownerId: item.ownerId,
        title: item.title,
        slug: item.slug,
        parentId: item.parentId,
        categoryId: item.categoryId,
        displayOrder: item.displayOrder,
        isPublished: item.isPublished,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        deletedAt: item.deletedAt,
        customIcon: item.customIcon,
        iconColor: item.iconColor,
        contentType: item.contentType,
      };

      // Add payload summaries
      if (item.folderPayload) {
        formatted.folder = {
          viewMode: item.folderPayload.viewMode,
          sortMode: item.folderPayload.sortMode,
          includeReferencedContent: item.folderPayload.includeReferencedContent,
        };
      }
      if (item.notePayload) {
        formatted.note = {
          ...(item.notePayload.metadata as Record<string, unknown>),
          searchText: item.notePayload.searchText,
          // TODO(any-epic-phase-3b): widen `ContentListItem.note` in api-types.ts to include `searchText` + arbitrary metadata fields, or restrict the response to declared keys
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;
      }
      if (item.filePayload) {
        formatted.file = {
          fileName: item.filePayload.fileName,
          mimeType: item.filePayload.mimeType,
          fileSize: item.filePayload.fileSize.toString(),
          uploadStatus: item.filePayload.uploadStatus,
          url: item.filePayload.storageUrl,
          thumbnailUrl: item.filePayload.thumbnailUrl,
          width: item.filePayload.width,
          height: item.filePayload.height,
        };
      }
      if (item.htmlPayload) {
        formatted.html = {
          isTemplate: item.htmlPayload.isTemplate,
          searchText: item.htmlPayload.searchText,
          // TODO(any-epic-phase-3b): widen `ContentListItem.html` in api-types.ts to include `searchText`, or drop searchText from this response
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;
      }
      if (item.codePayload) {
        formatted.code = {
          language: item.codePayload.language,
          searchText: item.codePayload.searchText,
          // TODO(any-epic-phase-3b): widen `ContentListItem.code` in api-types.ts to include `searchText`, or drop searchText from this response
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;
      }
      if (item.chatPayload) {
        const msgs = Array.isArray(item.chatPayload.messages)
          ? (item.chatPayload.messages as unknown as StoredChatMessage[])
          : [];
        formatted.chat = {
          messageCount: msgs.length,
          lastMessage: msgs.length > 0 ? String(msgs[msgs.length - 1]?.content ?? "") : undefined,
        };
      }

      if (item.contentType === "folder") {
        formatted.childCount = item._count.children;
      }

      return formatted;
    });

    return NextResponse.json({
      success: true,
      data: {
        items: formattedItems,
        total,
        hasMore: offset + limit < total,
      },
    });
  } catch (error) {
    logger.error({
      layer: "content",
      event: "list:caught",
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
// POST /api/content/content - Create Content
// ============================================================

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
  try {
    const session = await withSpan(
      { layer: "auth", name: "session" },
      { summary: "session lookup" },
      async () => requireAuth(),
    );
    const body = (await request.json()) as CreateContentRequest;

    const {
      title: rawTitle,
      parentId,
      categoryId,
      peopleGroupId,
      personId,
      tiptapJson: rawTiptapJson,
      markdown,
      html,
      isTemplate,
      templateSchema,
      templateMetadata,
      code,
      language,
      url,
      subtype,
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
      engine,
      chartConfig,
      chartData,
      isFolder,
      customIcon,
      iconColor,
      viewMode,
      sortMode,
      includeReferencedContent,
      contentType: requestedContentType,
      chatMessages,
      chatMetadata,
      fromTemplateId,
      shortcutTargetId,
      position,
    } = body;

    let title = rawTitle;
    let tiptapJson = rawTiptapJson;

    if (fromTemplateId) {
      const pageTemplate = await prisma.pageTemplate.findFirst({
        where: {
          id: fromTemplateId,
          OR: [{ userId: session.user.id }, { userId: null }],
        },
        select: {
          id: true,
          title: true,
          defaultTitle: true,
          tiptapJson: true,
        },
      });

      if (!pageTemplate) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Page template not found",
            },
          },
          { status: 404 }
        );
      }

      tiptapJson = instantiateTemplateContent(
        JSON.parse(JSON.stringify(pageTemplate.tiptapJson)) as JSONContent
      );

      if (!title || !title.trim()) {
        title = pageTemplate.defaultTitle || pageTemplate.title;
      }

      prisma.pageTemplate
        .update({
          where: { id: pageTemplate.id },
          data: {
            usageCount: { increment: 1 },
          },
        })
        .catch(() => {});
    }

    // Validation
    if (!title || title.trim().length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Title is required",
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

    if (peopleGroupId && personId) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Content can only be assigned to one People target.",
          },
        },
        { status: 400 }
      );
    }

    let resolvedPeopleGroupId = peopleGroupId ?? null;
    let resolvedPersonId = personId ?? null;

    if (resolvedPeopleGroupId) {
      const group = await prisma.peopleGroup.findFirst({
        where: {
          id: resolvedPeopleGroupId,
          ownerId: session.user.id,
          deletedAt: null,
        },
        select: { id: true },
      });

      if (!group) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "People group not found",
            },
          },
          { status: 404 }
        );
      }
    }

    if (resolvedPersonId) {
      const person = await prisma.person.findFirst({
        where: {
          id: resolvedPersonId,
          ownerId: session.user.id,
          deletedAt: null,
        },
        select: { id: true },
      });

      if (!person) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Person not found",
            },
          },
          { status: 404 }
        );
      }
    }

    // Validate parent exists
    if (parentId) {
      // See create-document route for the rationale: optimistic file-tree
      // inserts pass a `temp-{ts}-{rand}` placeholder for parents that
      // haven't reached the DB yet. Short-circuit those to a clean 400
      // instead of letting Prisma surface a raw "invalid input syntax for
      // type uuid" dialog.
      if (!UUID_RE.test(parentId)) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "PARENT_NOT_READY",
              message:
                "Parent folder is still being created — try again in a moment.",
            },
          },
          { status: 400 },
        );
      }
      const parent = await prisma.contentNode.findUnique({
        where: { id: parentId },
      });

      if (!parent || parent.ownerId !== session.user.id) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Parent not found",
            },
          },
          { status: 404 }
        );
      }

      if (parent.deletedAt) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "Cannot add content to deleted parent",
            },
          },
          { status: 400 }
        );
      }

      // Nothing is ever STORED under a shortcut. A shortcut-folder does show
      // its target's contents in the tree, but those rows are a client-side
      // mirror of the real folder — parenting anything here would create a
      // second, invisible home for it.
      if (parent.contentType === "shortcut") {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message:
                "Cannot create content inside a shortcut. Create it in the folder the shortcut points to.",
            },
          },
          { status: 400 }
        );
      }

      if (parent.peopleGroupId || parent.personId) {
        if (
          (resolvedPeopleGroupId && resolvedPeopleGroupId !== parent.peopleGroupId) ||
          (resolvedPersonId && resolvedPersonId !== parent.personId)
        ) {
          return NextResponse.json(
            {
              success: false,
              error: {
                code: "VALIDATION_ERROR",
                message: "People assignment must match the parent folder.",
              },
            },
            { status: 400 }
          );
        }

        resolvedPeopleGroupId = parent.peopleGroupId;
        resolvedPersonId = parent.personId;
      }
    }

    // Generate unique slug
    const slug = await generateUniqueSlug(title, session.user.id);

    // Determine content type and prepare payload data
    let contentType: ContentType;
    let payloadData: CreatePayloadData;

    if (isFolder) {
      // Folder: create FolderPayload with view configuration
      contentType = "folder";
      payloadData = {
        folderPayload: {
          create: {
            viewMode: viewMode || "list",
            sortMode: sortMode !== undefined ? sortMode : null,
            viewPrefs: {},
            includeReferencedContent: includeReferencedContent ?? false,
          },
        },
      };
    } else if (tiptapJson || markdown) {
      contentType = "note";
      // Note payload
      const parsedJson: JSONContent = markdown
        ? markdownToTiptap(markdown)
        : (tiptapJson as JSONContent);
      const json = sanitizeTipTapJsonWithExtensions(
        parsedJson,
        getServerExtensions()
      ).json;

      const searchText = extractSearchTextFromTipTap(json);
      const wordCount = searchText.split(/\s+/).filter(Boolean).length;
      const readingTime = Math.ceil(wordCount / 200);

      payloadData = {
        notePayload: {
          create: {
            tiptapJson: json,
            searchText,
            metadata: {
              wordCount,
              characterCount: searchText.length,
              readingTime,
            },
          },
        },
      };
    } else if (html !== undefined) {
      // HTML payload
      contentType = isTemplate ? "template" : "html";
      const searchText = extractSearchTextFromHtml(html);

      payloadData = {
        htmlPayload: {
          create: {
            html,
            searchText,
            isTemplate: isTemplate || false,
            templateSchema: (templateSchema || null) as Prisma.InputJsonValue,
            templateMetadata: (templateMetadata || {}) as Prisma.InputJsonValue,
            renderMode: isTemplate ? "template" : "static",
            templateEngine: isTemplate ? "nunjucks" : null,
          },
        },
      };
    } else if (code !== undefined) {
      // Code payload
      contentType = "code";
      const searchText = extractSearchTextFromCode(code, language || "text");

      payloadData = {
        codePayload: {
          create: {
            code,
            language: language || "text",
            searchText,
            metadata: {},
          },
        },
      };
    } else if (url !== undefined) {
      // External payload (Phase 2)
      contentType = "external";
      const normalizedUrl = normalizeUrl(url);
      const resolvedCanonicalUrl = canonicalUrl
        ? normalizeUrl(canonicalUrl)
        : normalizedUrl;
      const domainParts = getExternalDomainParts(resolvedCanonicalUrl);

      payloadData = {
        externalPayload: {
          create: {
            url,
            normalizedUrl,
            canonicalUrl: resolvedCanonicalUrl,
            subtype: preserveHtml ? "preserved-html" : subtype || "website",
            readingStatus: readingStatus || "inbox",
            description: description?.trim() || null,
            resourceType: resourceType?.trim() || null,
            resourceRelationship: resourceRelationship?.trim() || null,
            userIntent: userIntent?.trim() || null,
            sourceDomain: domainParts.domain,
            sourceHostname: domainParts.hostname,
            faviconUrl: faviconUrl || null,
            preview: {}, // Will be populated by preview fetch
            captureMetadata: (captureMetadata || {}) as Prisma.InputJsonValue,
            matchMetadata: (matchMetadata || {}) as Prisma.InputJsonValue,
            preserveHtml: preserveHtml || false,
            preservedHtmlSnapshot: (preservedHtmlSnapshot || null) as Prisma.InputJsonValue,
            preservedHtmlCapturedAt:
              preserveHtml && preservedHtmlSnapshot ? new Date() : null,
          },
        },
      };
    } else if (engine !== undefined) {
      // Visualization payload
      contentType = "visualization";

      payloadData = {
        visualizationPayload: {
          create: {
            engine,
            config: chartConfig || {},
            data: chartData || {},
          },
        },
      } as CreatePayloadData;

      // Path A: drawings created from inside a note's block claim ownership
      // at creation. We validate the parent note actually exists + belongs to
      // the same user — otherwise we silently drop the claim (safer than
      // accepting a forged ownership link).
      const embedBody = body as unknown as {
        ownedByNoteId?: string | null;
        role?: string | null;
      };
      if (embedBody.ownedByNoteId) {
        const host = await prisma.contentNode.findFirst({
          where: {
            id: embedBody.ownedByNoteId,
            ownerId: session.user.id,
            deletedAt: null,
            contentType: "note",
          },
          select: { id: true },
        });
        if (host) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (payloadData as any).ownedByNoteId = host.id;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (payloadData as any).role = "referenced";
        }
      }
    } else if (requestedContentType === "chat") {
      // Chat payload
      contentType = "chat";
      payloadData = {
        chatPayload: {
          create: {
            messages: (chatMessages ?? []) as unknown as Prisma.InputJsonValue,
            metadata: (chatMetadata ?? {}) as unknown as Prisma.InputJsonValue,
          },
        },
      };
    } else if (
      requestedContentType === "data" &&
      (body as { dataMode?: string }).dataMode === "query"
    ) {
      // Query database (plan Phase 3): a saved search rendered as a table.
      // No columns — they are synthesized node projections; no rows — the
      // rows ARE the matching notes. Just a view and a default query.
      contentType = "data";
      const { buildDefaultView, DEFAULT_CONTENT_QUERY } = await import(
        "@/lib/domain/data"
      );
      const queryView = buildDefaultView();
      payloadData = {
        dataPayload: {
          create: {
            mode: "query",
            source: DEFAULT_CONTENT_QUERY as unknown as Prisma.InputJsonValue,
            searchText: title.toLowerCase(),
            views: {
              create: [
                {
                  ownerId: session.user.id,
                  name: "Results",
                  mode: queryView.mode,
                  access: queryView.access,
                  section: queryView.section,
                  filters: queryView.filters as unknown as Prisma.InputJsonValue,
                  sorts: queryView.sorts as unknown as Prisma.InputJsonValue,
                  groupByColumnId: queryView.groupByColumnId,
                  columnPrefs: queryView.columnPrefs as unknown as Prisma.InputJsonValue,
                  config: queryView.config as unknown as Prisma.InputJsonValue,
                  position: queryView.position,
                },
              ],
            },
          },
        },
      };
    } else if (requestedContentType === "data") {
      // User-defined database (DATABASE-CONTENT-TYPE-PLAN → Phase 1a).
      //
      // Seeded with ONE text column named "Name" and one grid view —
      // deliberately not Notion's Name/Tags/Date. Columns a user did not ask
      // for are noise they must delete before they can start, and the primary
      // column has to exist because titles and promotion depend on it.
      contentType = "data";
      const { buildDefaultColumns, buildDefaultView, deriveTableSearchText } =
        await import("@/lib/domain/data");

      const seedColumns = buildDefaultColumns();
      const seedView = buildDefaultView();

      payloadData = {
        dataPayload: {
          create: {
            mode: "inline",
            source: {} as unknown as Prisma.InputJsonValue,
            searchText: deriveTableSearchText(
              title,
              seedColumns.map((c) => ({
                ...c,
                id: "",
                deletedAt: null,
              }))
            ),
            columns: {
              create: seedColumns.map((c) => ({
                key: c.key,
                name: c.name,
                type: c.type,
                position: c.position,
                isPrimary: c.isPrimary,
                config: c.config as unknown as Prisma.InputJsonValue,
                description: c.description,
              })),
            },
            views: {
              create: [
                {
                  ownerId: session.user.id,
                  name: seedView.name,
                  mode: seedView.mode,
                  access: seedView.access,
                  section: seedView.section,
                  filters: seedView.filters as unknown as Prisma.InputJsonValue,
                  sorts: seedView.sorts as unknown as Prisma.InputJsonValue,
                  groupByColumnId: seedView.groupByColumnId,
                  columnPrefs: seedView.columnPrefs as unknown as Prisma.InputJsonValue,
                  config: seedView.config as unknown as Prisma.InputJsonValue,
                  position: seedView.position,
                },
              ],
            },
          },
        },
      };
    } else if (requestedContentType === "workflow") {
      // User-authored workflow — seeded with the job-application starter
      // graph; edited in the builder (workflows extension content viewer).
      contentType = "workflow";
      const { blankWorkflowGraph, WDK_INTERPRETER_ENGINE } = await import(
        "@/extensions/workflows/graph/schema"
      );
      payloadData = {
        workflowPayload: {
          create: {
            engine: WDK_INTERPRETER_ENGINE,
            definition: blankWorkflowGraph() as unknown as Prisma.InputJsonValue,
            enabled: true,
          },
        },
      };
    } else if (requestedContentType === "demo") {
      // Live Demo (LIVE-DEMOS-PLAN.md §4): a holder whose children are the
      // site. Validated in full before the node exists (see create.ts).
      const { buildDemoPayloadCreate } = await import(
        "@/extensions/live-demos/server/create"
      );
      const demo = await buildDemoPayloadCreate(session.user.id, body.demo, parentId || null);
      if (demo.error || !demo.payload) {
        return NextResponse.json(
          { success: false, error: demo.error ?? { code: "VALIDATION_ERROR", message: "Invalid demo." } },
          { status: demo.error?.code === "SLUG_TAKEN" ? 409 : demo.error?.code === "NOT_FOUND" ? 404 : 400 }
        );
      }
      contentType = "demo";
      payloadData = demo.payload as unknown as CreatePayloadData;
    } else if (requestedContentType === "env") {
      // `.env` (LIVE-DEMOS-PLAN L4): created EMPTY. Values only ever arrive
      // through the owner's .env editor (PATCH /api/live-demos/env/[id]), never
      // through this generic create body, so no secret rides a create request.
      const { emptyEnvPayloadCreate } = await import("@/lib/domain/env/server/secrets");
      contentType = "env";
      payloadData = { envPayload: { create: emptyEnvPayloadCreate() } };
    } else if (shortcutTargetId !== undefined) {
      // A pointer at another ContentNode. The shortcut is its own row, so it
      // carries its own title, parent, order and icon — renaming or moving it
      // never touches the target.
      if (!UUID_RE.test(shortcutTargetId)) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "shortcutTargetId must be a content id",
            },
          },
          { status: 400 }
        );
      }

      const target = await prisma.contentNode.findFirst({
        where: {
          id: shortcutTargetId,
          ownerId: session.user.id,
          deletedAt: null,
        },
        select: {
          id: true,
          shortcutPayload: { select: { targetContentId: true } },
        },
      });

      if (!target) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "NOT_FOUND",
              message: "Shortcut target not found",
            },
          },
          { status: 404 }
        );
      }

      // Shortcut-to-shortcut collapses to a single hop. Chains would multiply
      // the ways a click can dead-end: every link is independently trashable,
      // so an N-link chain has N chances to break instead of one.
      let resolvedTargetId = target.id;
      if (target.shortcutPayload) {
        const innerTargetId = target.shortcutPayload.targetContentId;
        const innerTarget = innerTargetId
          ? await prisma.contentNode.findFirst({
              where: {
                id: innerTargetId,
                ownerId: session.user.id,
                deletedAt: null,
              },
              select: { id: true },
            })
          : null;

        if (!innerTarget) {
          return NextResponse.json(
            {
              success: false,
              error: {
                code: "VALIDATION_ERROR",
                message:
                  "That shortcut is broken, so a shortcut to it would be too.",
              },
            },
            { status: 400 }
          );
        }
        resolvedTargetId = innerTarget.id;
      }

      contentType = "shortcut";
      payloadData = {
        shortcutPayload: {
          create: {
            target: { connect: { id: resolvedTargetId } },
          },
        },
      };
    } else {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              "Must specify one of: isFolder, tiptapJson, markdown, html, code, url, engine, shortcutTargetId, or contentType: 'chat'",
          },
        },
        { status: 400 }
      );
    }

    // Create content node — retry on slug uniqueness collisions.
    // generateUniqueSlug's check-then-insert isn't atomic, so two concurrent
    // creates with the same title can both resolve to the same slug and then
    // race on INSERT. Rapid NodeView re-mounts of embedded drawings tripped
    // this. We retry with a short random suffix on P2002 against (ownerId, slug).
    // "top": first among the siblings the tree will show it with (same parent
    // and, for people-mounted content, the same mount) — see displayOrderForTop.
    let displayOrder: number | undefined;
    if (position === "top") {
      const firstSibling = await prisma.contentNode.findFirst({
        where: {
          ownerId: session.user.id,
          parentId: parentId || null,
          peopleGroupId: resolvedPeopleGroupId,
          personId: resolvedPersonId,
          deletedAt: null,
        },
        orderBy: { displayOrder: "asc" },
        select: { displayOrder: true },
      });
      displayOrder = displayOrderForTop(firstSibling?.displayOrder ?? null);
    }

    const createWithSlug = (attemptSlug: string) =>
      prisma.contentNode.create({
        data: {
          ownerId: session.user.id,
          title,
          slug: attemptSlug,
          contentType,
          ...(displayOrder !== undefined ? { displayOrder } : {}),
          parentId: parentId || null,
          categoryId: categoryId || null,
          peopleGroupId: resolvedPeopleGroupId,
          personId: resolvedPersonId,
          customIcon: customIcon || null,
          iconColor: iconColor || null,
          ...payloadData,
        },
        include: CONTENT_WITH_PAYLOADS,
      });

    let content: Awaited<ReturnType<typeof createWithSlug>> | null = null;
    let attemptSlug = slug;
    for (let attempt = 0; attempt < 3 && !content; attempt++) {
      try {
        content = await createWithSlug(attemptSlug);
      } catch (e) {
        const err = e as { code?: string; meta?: { target?: string[] } };
        const isSlugConflict =
          err.code === "P2002" &&
          (err.meta?.target?.includes("slug") ?? true);
        if (!isSlugConflict) throw e;
        const suffix = Math.random().toString(36).slice(2, 8);
        attemptSlug = `${slug}-${suffix}`;
      }
    }
    if (!content) {
      throw new Error("Could not resolve unique slug after retries");
    }

    // "+" made beside a row (an image, a file): file it right after that row
    // (create-target.ts resolveCreateAnchor). Same slot logic every other
    // arrival uses; the row exists now, so it is placed, not pre-numbered.
    const afterId =
      position && typeof position === "object" && typeof position.afterId === "string" && UUID_RE.test(position.afterId)
        ? position.afterId
        : null;
    if (afterId) {
      await placeExistingRow({
        ownerId: session.user.id,
        rowId: content.id,
        parentId: parentId || null,
        placement: { afterId },
      });
      const placed = await prisma.contentNode.findUnique({
        where: { id: content.id },
        select: { displayOrder: true },
      });
      if (placed) content = { ...content, displayOrder: placed.displayOrder };
    }

    if (content.externalPayload) {
      await ensureWebResourceForExternalContent(session.user.id, {
        contentId: content.id,
        url: content.externalPayload.url,
        canonicalUrl: content.externalPayload.canonicalUrl,
        title: content.title,
        faviconUrl: content.externalPayload.faviconUrl,
      });
      content = await prisma.contentNode.findUnique({
        where: { id: content.id },
        include: CONTENT_WITH_PAYLOADS,
      });
      if (!content) {
        throw new Error("Created external content could not be reloaded");
      }
    }

    // Folder Studio auto-context: a new child changes the parent's roll-up
    // inputs. Root-level creates have no parent chain to flag (no-op).
    after(() => markContextDirty([parentId || null]));

    // Databases seed AgenticMetadata at REFERENCE immediately (plan B1):
    // covered from birth, resolved on the sweep's first pass via the schema
    // digest, and never a member of the permanently-uncovered set. Uses the
    // canonical upsert so the row shape stays owned by the metadata module.
    if (content.contentType === "data") {
      const createdId = content.id;
      const ownerId = session.user.id;
      after(async () => {
        const [{ setContextMode }, { ContextMode }] = await Promise.all([
          import("@/lib/domain/ai-context/metadata"),
          import("@/lib/database/generated/prisma"),
        ]);
        await setContextMode(ownerId, createdId, ContextMode.REFERENCE);
      });
    }

    // Format response
    const response: ContentDetailResponse = {
      id: content.id,
      ownerId: content.ownerId,
      title: content.title,
      slug: content.slug,
      parentId: content.parentId,
      categoryId: content.categoryId,
      peopleGroupId: content.peopleGroupId,
      personId: content.personId,
      displayOrder: content.displayOrder,
      isPublished: content.isPublished,
      customIcon: content.customIcon,
      iconColor: content.iconColor,
      contentType: content.contentType,
      createdAt: content.createdAt,
      updatedAt: content.updatedAt,
      deletedAt: content.deletedAt,
    };

    // Add full payload data in response
    if (content.folderPayload) {
      response.folder = {
        viewMode: content.folderPayload.viewMode,
        sortMode: content.folderPayload.sortMode,
        viewPrefs: content.folderPayload.viewPrefs as Record<string, unknown>,
        includeReferencedContent: content.folderPayload.includeReferencedContent,
      };
    }
    if (content.notePayload) {
      response.note = {
        tiptapJson: content.notePayload.tiptapJson as unknown as JSONContent,
        searchText: content.notePayload.searchText,
        metadata: content.notePayload.metadata as Record<string, unknown>,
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
    if (content.externalPayload) {
      response.external = formatExternalResponse(content.externalPayload);
    }
    if (content.chatPayload) {
      response.chat = {
        messages: (content.chatPayload.messages ?? []) as unknown as StoredChatMessage[],
        metadata: (content.chatPayload.metadata ?? {}) as Record<string, unknown>,
      };
    }

    return NextResponse.json(
      {
        success: true,
        data: response,
      },
      { status: 201 }
    );
  } catch (error) {
    logger.error({
      layer: "content",
      event: "create:caught",
      summary: "POST caught — translated to 500",
      error,
    });
    // In development, surface the real error to the client so toasts become
    // actionable. In production, keep the generic message to avoid leaking
    // internal details. Prisma errors have a `.code` (e.g. "P2002") which
    // is safe to pass through either way.
    const isDev = process.env.NODE_ENV !== "production";
    const err = error as { code?: string; message?: string };
    return NextResponse.json(
      {
        success: false,
        error: {
          code: err.code || "SERVER_ERROR",
          message: isDev
            ? `Failed to create content: ${err.message || String(error)}`
            : "Failed to create content",
        },
      },
      { status: 500 }
    );
  }
  });
}
