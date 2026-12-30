/**
 * Conversations API — collection endpoint.
 *
 * GET  /api/conversations               — list user's conversations
 *   ?kind=note_chat|scribe              (optional) one kind; default note_chat
 *   ?q=<text>                           (optional) title / message text match
 *   ?forContentNodeIds=id1,id2          (optional) restrict to chats
 *                                       associated with any of these nodes
 *   ?targetFolderId=<id>                (optional) chats of this folder
 *   ?cursor=<conv-id>                   (optional) pagination
 *   ?limit=<n>                          (optional) page size (max 100)
 *
 * POST /api/conversations               — create a new conversation
 *   body: { title?: string,
 *           kind?: "note_chat" | "scribe",
 *           parentConversationId?: string,
 *           targetFolderId?: string,
 *           seedMessage?: { text: string, metadata?: object },
 *           snapshotContentNodeIds?: string[],
 *           fromContentNodeId?: string,
 *           originContentNodeId?: string }
 *   `kind` is create-only — the PATCH surface never exposes it.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth";
import {
  CONVERSATION_KINDS,
  ConversationInputError,
  ConversationNotFoundError,
  createConversation,
  isConversationKind,
  listConversations,
  type ConversationKind,
  type CreateConversationInput,
  type ListConversationsOptions,
  type SeedMessageInput,
} from "@/lib/features/conversations";
import { logger, withRouteTrace, withSpan } from "@/lib/core/logger";

const ROUTE_PATH = "/api/conversations";

/** Longest seed a delegation may write as the child's first turn. */
const SEED_TEXT_MAX = 20_000;

export async function GET(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => requireAuth(),
      );

      const url = new URL(request.url);
      const opts: ListConversationsOptions = {};

      const kindParam = url.searchParams.get("kind");
      if (kindParam !== null) {
        if (!isConversationKind(kindParam)) {
          return badRequest(
            `kind must be one of ${CONVERSATION_KINDS.join(", ")}`,
          );
        }
        opts.kind = kindParam;
      }

      const forIdsParam = url.searchParams.get("forContentNodeIds");
      const targetFolderId = url.searchParams.get("targetFolderId");
      const q = url.searchParams.get("q");
      if (q && q.trim()) opts.query = q.trim().slice(0, 200);
      if (forIdsParam) {
        opts.forContentNodeIds = forIdsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      }
      if (targetFolderId) {
        opts.targetFolderId = targetFolderId;
      }

      const cursor = url.searchParams.get("cursor");
      if (cursor) opts.cursor = cursor;

      const limitParam = url.searchParams.get("limit");
      if (limitParam) {
        const n = Number.parseInt(limitParam, 10);
        if (Number.isFinite(n) && n > 0) opts.limit = n;
      }

      const items = await withSpan(
        { layer: "ai", name: "conv.list" },
        {
          attrs: {
            kind: opts.kind ?? "note_chat",
            for_content_count: opts.forContentNodeIds?.length ?? 0,
            paginated: opts.cursor !== undefined,
          },
        },
        async () => listConversations(session.user.id, opts),
      );

      return NextResponse.json({
        success: true,
        data: { items },
      });
    } catch (error) {
      return handleError("GET", error);
    }
  });
}

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => requireAuth(),
      );

      const body = (await request.json()) as Partial<
        Record<keyof CreateConversationInput, unknown>
      >;

      let kind: ConversationKind | undefined;
      if (body.kind !== undefined && body.kind !== null) {
        if (!isConversationKind(body.kind)) {
          return badRequest(
            `kind must be one of ${CONVERSATION_KINDS.join(", ")}`,
          );
        }
        kind = body.kind;
      }
      const parentConversationId = optionalId(body.parentConversationId);
      if (parentConversationId === false) {
        return badRequest("parentConversationId must be a non-empty string");
      }
      const targetFolderId = optionalId(body.targetFolderId);
      if (targetFolderId === false) {
        return badRequest("targetFolderId must be a non-empty string");
      }
      const seedMessage = parseSeedMessage(body.seedMessage);
      if (seedMessage === false) {
        return badRequest(
          `seedMessage must be { text: non-empty string (≤ ${SEED_TEXT_MAX} chars), metadata?: object }`,
        );
      }

      const input: CreateConversationInput = {
        title: typeof body.title === "string" ? body.title : null,
        kind,
        parentConversationId,
        targetFolderId,
        seedMessage,
        snapshotContentNodeIds: Array.isArray(body.snapshotContentNodeIds)
          ? body.snapshotContentNodeIds.filter(
              (id): id is string => typeof id === "string" && id.length > 0,
            )
          : undefined,
        fromContentNodeId: optionalId(body.fromContentNodeId) || undefined,
        originContentNodeId: optionalId(body.originContentNodeId) || undefined,
      };

      const conversation = await createConversation(session.user.id, input);

      return NextResponse.json(
        { success: true, data: conversation },
        { status: 201 },
      );
    } catch (error) {
      return handleError("POST", error);
    }
  });
}

/**
 * `undefined` when absent, the id when a non-empty string, `false` when
 * present but malformed (so the route can 400 instead of silently dropping).
 */
function optionalId(value: unknown): string | undefined | false {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" && value.length > 0) return value;
  return false;
}

function parseSeedMessage(
  value: unknown,
): SeedMessageInput | undefined | false {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const { text, metadata } = value as { text?: unknown; metadata?: unknown };
  if (typeof text !== "string" || !text.trim() || text.length > SEED_TEXT_MAX) {
    return false;
  }
  if (metadata !== undefined && metadata !== null) {
    if (typeof metadata !== "object" || Array.isArray(metadata)) return false;
  }
  return {
    text,
    metadata: metadata ? (metadata as Record<string, unknown>) : undefined,
  };
}

function badRequest(message: string): NextResponse {
  return NextResponse.json(
    { success: false, error: message },
    { status: 400 },
  );
}

function handleError(method: "GET" | "POST", error: unknown): NextResponse {
  if (
    error instanceof Error &&
    error.message === "Authentication required"
  ) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  // Wrong-kind inputs (a scribe session born from a content node) are the
  // caller's mistake; a parent/folder the caller does not own is "not found".
  if (error instanceof ConversationInputError) {
    return badRequest(error.message);
  }
  if (error instanceof ConversationNotFoundError) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 404 },
    );
  }

  logger.error({
    layer: "ai",
    event: `conversations:${method.toLowerCase()}:caught`,
    summary: `${method} ${ROUTE_PATH} caught — 500`,
    error,
  });
  return NextResponse.json(
    {
      success: false,
      error: "Conversation request failed",
      details: error instanceof Error ? error.message : "Unknown error",
    },
    { status: 500 },
  );
}
