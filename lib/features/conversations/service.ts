/**
 * Conversation Service
 *
 * Server-only CRUD over the Conversation / ConversationMessage /
 * ConversationAssociation tables. Every operation is ownership-gated
 * — queries filter on `ownerId` so users can never read or mutate
 * another user's conversations.
 *
 * Session 2 scope: create, get, list, append, update, soft-delete.
 * Association mutation (mention/tool-call auto, manual pin) lives in
 * Session 4. Archive-to-ContentNode and edit/branch lineage land later.
 *
 * Telemetry: lightweight `conv.*` span events per the plan's
 * observability standards. State changes only — no per-message events.
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import type { UIMessage } from "ai";
import {
  CONTEXT_MARKS_KEY,
  mergeContextMarks,
  readContextMarks,
  type ContextMarks,
} from "@/lib/domain/ai/context-marks";
import { Prisma } from "@/lib/database/generated/prisma";
import { logger } from "@/lib/core/logger";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { isUuid } from "@/lib/domain/content/uuid";
import { WINDOW_REF_LINK_TYPE } from "@/lib/domain/content/window-refs";
import { publishConversationEvent } from "./events";
import type {
  AppendMessageInput,
  ConversationDetail,
  ConversationMessageView,
  ConversationAssociationView,
  ConversationSummary,
  CreateConversationInput,
  ListConversationsOptions,
  UpdateConversationPatch,
} from "./types";
import { OWNER_CONVERSATION } from "./owner-scope";
import { blankScribeWhere, isBareScribeCreate } from "./blank-session";

/** Thrown when a conversation lookup matches a row not owned by the requester. */
export class ConversationNotFoundError extends Error {
  constructor(id: string) {
    super(`Conversation ${id} not found`);
    this.name = "ConversationNotFoundError";
  }
}

/**
 * Thrown when an input combination is invalid for the conversation's kind
 * (SCRIBE-PLAN §2 P1 / D8) — e.g. asking a `scribe` session to materialize
 * a chat ContentNode. Routes map it to 400; it is a caller bug, not a
 * missing row.
 */
export class ConversationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversationInputError";
  }
}

const DEFAULT_LIST_LIMIT = 25;
const MAX_LIST_LIMIT = 100;

/**
 * Fields every summary needs — one select shared by the list and the
 * post-patch re-read so `toSummary` never sees a row missing a column.
 */
const SUMMARY_SELECT = {
  id: true,
  title: true,
  kind: true,
  parentConversationId: true,
  archivedToContentNodeId: true,
  activeContextId: true,
  targetFolderId: true,
  targetFolder: { select: { title: true } },
  createdAt: true,
  updatedAt: true,
  lastMessageAt: true,
} satisfies Prisma.ConversationSelect;

// ────────────────────────────────────────────────────────────────────────────
// Read
// ────────────────────────────────────────────────────────────────────────────

/**
 * List a user's conversations of ONE kind — note chats most recently
 * updated first, Scribe sessions by last message (SCRIBE-PLAN §2 P2).
 *
 * `kind` defaults to `note_chat` so every pre-Scribe caller keeps its
 * view; Scribe sessions never leak into note tabs or the picker.
 *
 * When `forContentNodeIds` is provided, only conversations associated
 * with any of those nodes are returned — this is the sidebar query.
 * Soft-deleted conversations (`deletedAt IS NOT NULL`) are excluded.
 */
export async function listConversations(
  userId: string,
  options: ListConversationsOptions = {},
): Promise<ConversationSummary[]> {
  const limit = Math.min(
    options.limit ?? DEFAULT_LIST_LIMIT,
    MAX_LIST_LIMIT,
  );
  const kind = options.kind ?? "note_chat";

  const where: Prisma.ConversationWhereInput = {
    ownerId: userId,
    deletedAt: null,
    ...OWNER_CONVERSATION,
    kind,
  };

  // Folder history (AI v3 core S3): every conversation targeted at this
  // folder — the "chats of this folder" view.
  if (options.targetFolderId) {
    where.targetFolderId = options.targetFolderId;
  }

  const term = options.query?.trim();
  if (term) {
    where.OR = [
      { title: { contains: term, mode: "insensitive" } },
      {
        messages: {
          some: {
            isHidden: false,
            textCache: { contains: term, mode: "insensitive" },
          },
        },
      },
    ];
  }

  if (options.forContentNodeIds && options.forContentNodeIds.length > 0) {
    where.associations = {
      some: { contentNodeId: { in: options.forContentNodeIds } },
    };
  }

  const cursorClause: Pick<Prisma.ConversationFindManyArgs, "cursor" | "skip"> =
    options.cursor
      ? { cursor: { id: options.cursor }, skip: 1 }
      : {};

  // Scribe's stream is chronological by activity (the `[ownerId, kind,
  // lastMessageAt]` index); an empty session (lastMessageAt null) sorts
  // last, then updatedAt breaks ties. Note chats keep today's ordering.
  const orderBy: Prisma.ConversationOrderByWithRelationInput[] =
    kind === "scribe"
      ? [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }]
      : [{ updatedAt: "desc" }];

  const rows = await prisma.conversation.findMany({
    where,
    orderBy,
    take: limit,
    ...cursorClause,
    select: SUMMARY_SELECT,
  });

  return rows.map(toSummary);
}

/**
 * Cumulative estimated spend (cost metering): sum persisted write-time
 * costs from assistant metadata; count unpriced turns separately so the
 * total never silently absorbs $0 placeholders.
 */
function computeSpend(
  messages: Array<{ role: string; metadata: unknown }>,
): { usd: number; pricedTurns: number; unpricedTurns: number } {
  const spend = { usd: 0, pricedTurns: 0, unpricedTurns: 0 };
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    const cost = (m.metadata as { cost?: unknown } | null)?.cost;
    if (!cost || typeof cost !== "object") continue;
    const c = cost as { usd?: unknown; unpriced?: unknown };
    if (typeof c.usd === "number" && Number.isFinite(c.usd)) {
      spend.usd += c.usd;
      spend.pricedTurns += 1;
    } else if (c.unpriced === true) {
      spend.unpricedTurns += 1;
    }
  }
  return spend;
}

/** Get a single conversation with messages + associations. */
export async function getConversation(
  userId: string,
  conversationId: string,
): Promise<ConversationDetail> {
  const row = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION, id: conversationId, ownerId: userId, deletedAt: null },
    include: {
      messages: {
        where: { isHidden: false },
        orderBy: { createdAt: "asc" },
      },
      associations: true,
      targetFolder: { select: { title: true } },
      archivedToContentNode: {
        select: { parent: { select: { id: true, title: true } } },
      },
    },
  });

  if (!row) throw new ConversationNotFoundError(conversationId);

  const chatParent = row.archivedToContentNode?.parent ?? null;
  return {
    ...toSummary(row),
    // Chats serve their location: parent folder is the target unless the
    // user set an explicit one (explicit wins; inference fills the gap).
    inferredTargetFolder: chatParent
      ? { id: chatParent.id, title: chatParent.title }
      : null,
    messages: row.messages.map(toMessageView),
    associations: row.associations.map(toAssociationView),
    spend: computeSpend(row.messages),
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Write
// ────────────────────────────────────────────────────────────────────────────

/**
 * Create a conversation, optionally with snapshot associations.
 *
 * Snapshot association validation: only `contentNodeIds` owned by the
 * user and not soft-deleted are written. Invalid ids are dropped
 * silently — the picker shouldn't break on stale panel state.
 */
export async function createConversation(
  userId: string,
  input: CreateConversationInput = {},
): Promise<ConversationDetail> {
  const kind = input.kind ?? "note_chat";

  // A Scribe session lives above the tree (D8): it is never born from a
  // content node and never promoted from an archived chat. Refuse rather
  // than silently drop — a caller passing these has the wrong kind.
  if (kind === "scribe" && (input.originContentNodeId || input.fromContentNodeId)) {
    throw new ConversationInputError(
      "A scribe conversation cannot take originContentNodeId or fromContentNodeId — Scribe sessions never materialize a chat ContentNode",
    );
  }

  // One blank Scribe session at most: a bare request for a session gets the
  // blank one the caller already has, newest first, instead of a second
  // "Untitled session" (blank-session.ts says why this is the seam).
  if (isBareScribeCreate(input)) {
    const blank = await prisma.conversation.findFirst({
      // The spread is repeated on purpose: `pnpm demos:gateway:check` reads each call site.
      where: { ...OWNER_CONVERSATION, ...blankScribeWhere(userId) },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (blank) return getConversation(userId, blank.id);
  }

  // ─── Promotion path ───
  // When `fromContentNodeId` is set, this is a "promote archived chat
  // ContentNode to live Conversation" operation. Idempotent: if a
  // Conversation already points back at the same ContentNode via
  // `archivedToContentNodeId`, that conversation is reused (we just
  // add the new snapshot associations and return).
  if (input.fromContentNodeId) {
    return promoteContentNodeToConversation(userId, input);
  }

  // Ownership-validated links (never trust a client id — same rule as
  // `updateConversation`): the lineage parent must be the caller's live
  // conversation; the create-time target (F3) must be the caller's live
  // folder.
  if (input.parentConversationId) {
    const parent = await prisma.conversation.findFirst({
      where: { ...OWNER_CONVERSATION, id: input.parentConversationId, ownerId: userId, deletedAt: null },
      select: { id: true },
    });
    if (!parent) throw new ConversationNotFoundError(input.parentConversationId);
  }
  if (input.targetFolderId) {
    const ownedFolder = await prisma.contentNode.findFirst({
      where: {
        id: input.targetFolderId,
        ownerId: userId,
        deletedAt: null,
        contentType: "folder",
      },
      select: { id: true },
    });
    if (!ownedFolder) throw new ConversationNotFoundError(input.targetFolderId);
  }

  const snapshotIds = Array.from(
    new Set(input.snapshotContentNodeIds ?? []),
  );

  // Pre-validate snapshot ids in a single query — drop any that aren't
  // owned by this user or are soft-deleted.
  let validSnapshotIds: string[] = [];
  if (snapshotIds.length > 0) {
    const found = await prisma.contentNode.findMany({
      where: {
        id: { in: snapshotIds },
        ownerId: userId,
        deletedAt: null,
      },
      select: { id: true },
    });
    validSnapshotIds = found.map((c) => c.id);
  }

  // The delegation handoff (P5): one user turn written with the row, in the
  // same transaction (nested create), so a child chat is never observable
  // without its seed. Shape mirrors `appendMessage` for a text-only turn.
  const seed = input.seedMessage;
  const seedAt = new Date();

  const row = await prisma.conversation.create({
    data: {
      ownerId: userId,
      kind,
      title: input.title ?? null,
      parentConversationId: input.parentConversationId ?? null,
      targetFolderId: input.targetFolderId ?? null,
      lastMessageAt: seed ? seedAt : null,
      messages: seed
        ? {
            create: [
              {
                role: "user" as const,
                parts: [
                  { type: "text", text: seed.text },
                ] as unknown as Prisma.InputJsonValue,
                textCache: seed.text,
                metadata: seed.metadata
                  ? (seed.metadata as unknown as Prisma.InputJsonValue)
                  : Prisma.JsonNull,
                createdAt: seedAt,
              },
            ],
          }
        : undefined,
      associations: validSnapshotIds.length
        ? {
            create: validSnapshotIds.map((contentNodeId) => ({
              contentNodeId,
              source: "snapshot" as const,
            })),
          }
        : undefined,
    },
    include: {
      messages: true,
      associations: true,
      archivedToContentNode: {
        select: { parent: { select: { id: true, title: true } } },
      },
    },
  });

  logger.info({
    layer: "ai",
    event: "conv.create",
    summary: `conversation created (${kind}, ${validSnapshotIds.length} snapshot assoc${seed ? ", seeded" : ""})`,
    attrs: {
      conversation_id: row.id,
      kind,
      snapshot_count: validSnapshotIds.length,
      parent_conversation_id: input.parentConversationId ?? "none",
      target_folder_id: input.targetFolderId ?? "none",
      seeded: Boolean(seed),
    },
  });

  publishConversationEvent(userId, {
    type: "conversation.created",
    conversationId: row.id,
    contentNodeIds: validSnapshotIds,
    at: new Date().toISOString(),
  });

  // WS6 (Chat Outputs & References): eagerly materialize the side chat as a
  // referenced ContentNode nested under its origin, so it appears in the tree
  // and can own its generated outputs (WS3). Non-fatal — a failure here must
  // never break conversation creation.
  if (input.originContentNodeId) {
    try {
      await ensureConversationContentNode(userId, row.id, {
        ownerContentId: input.originContentNodeId,
      });
    } catch (error) {
      logger.warn({
        layer: "ai",
        event: "conv.materialize_failed",
        summary: `failed to materialize side-chat node for ${row.id}`,
        error,
      });
    }
  }

  const chatParent = row.archivedToContentNode?.parent ?? null;
  return {
    ...toSummary(row),
    // Chats serve their location: parent folder is the target unless the
    // user set an explicit one (explicit wins; inference fills the gap).
    inferredTargetFolder: chatParent
      ? { id: chatParent.id, title: chatParent.title }
      : null,
    messages: row.messages.map(toMessageView),
    associations: row.associations.map(toAssociationView),
    spend: computeSpend(row.messages),
  };
}

/**
 * Promote a `chat`-type ContentNode (legacy "Save conversation" output)
 * into a first-class Conversation. Copies the stored messages into
 * ConversationMessage rows and links the new conversation back to its
 * source via `archivedToContentNodeId`. Idempotent on that link —
 * picking the same archived chat twice reuses the same Conversation
 * rather than producing duplicates.
 */
async function promoteContentNodeToConversation(
  userId: string,
  input: CreateConversationInput,
): Promise<ConversationDetail> {
  const fromId = input.fromContentNodeId!;
  const snapshotIds = Array.from(
    new Set(input.snapshotContentNodeIds ?? []),
  );

  // Reuse existing if already promoted. We must match ANY conversation
  // archived to this node — including soft-deleted ones — because
  // `archivedToContentNodeId` is unique: a trashed conversation still
  // occupies it, so skipping it and creating a new row would violate the
  // constraint. If the match is soft-deleted (the chat's conversation was
  // trashed but the node lives on), restore it — re-opening/re-pinning a
  // chat should resurrect its conversation.
  const existing = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION,
      ownerId: userId,
      archivedToContentNodeId: fromId,
    },
    include: {
      messages: true,
      associations: true,
      archivedToContentNode: {
        select: { parent: { select: { id: true, title: true } } },
      },
    },
  });

  if (existing) {
    if (existing.deletedAt) {
      await prisma.conversation.update({
        where: { id: existing.id },
        data: { deletedAt: null },
      });
    }
    // Top up the snapshot associations to current panel set.
    if (snapshotIds.length > 0) {
      const validSnapshots = await prisma.contentNode.findMany({
        where: {
          id: { in: snapshotIds },
          ownerId: userId,
          deletedAt: null,
        },
        select: { id: true },
      });
      const validIds = validSnapshots.map((c) => c.id);
      for (const cid of validIds) {
        await prisma.conversationAssociation.upsert({
          where: {
            conversationId_contentNodeId: {
              conversationId: existing.id,
              contentNodeId: cid,
            },
          },
          update: {
            source: "manual" as const,
            lastReferencedAt: new Date(),
          },
          create: {
            conversationId: existing.id,
            contentNodeId: cid,
            source: "manual" as const,
          },
        });
      }
    }
    const reread = await prisma.conversation.findUniqueOrThrow({
      where: { id: existing.id },
      include: {
      messages: true,
      associations: true,
      archivedToContentNode: {
        select: { parent: { select: { id: true, title: true } } },
      },
    },
    });
    // Re-pinned an existing promoted chat — surface as a create so any
    // sidebar bound to these content nodes refreshes its tab list.
    publishConversationEvent(userId, {
      type: "conversation.created",
      conversationId: reread.id,
      contentNodeIds: reread.associations.map((a) => a.contentNodeId),
      at: new Date().toISOString(),
    });
    const rereadParent = reread.archivedToContentNode?.parent ?? null;
    return {
      ...toSummary(reread),
      inferredTargetFolder: rereadParent
        ? { id: rereadParent.id, title: rereadParent.title }
        : null,
      messages: reread.messages.map(toMessageView),
      associations: reread.associations.map(toAssociationView),
      spend: computeSpend(reread.messages),
    };
  }

  // Fetch source ContentNode + ChatPayload (ownership-gated).
  const source = await prisma.contentNode.findFirst({
    where: { id: fromId, ownerId: userId, deletedAt: null },
    include: { chatPayload: true },
  });
  if (!source || !source.chatPayload) {
    throw new Error(`Chat ContentNode ${fromId} not found or has no payload`);
  }

  // Translate stored chat messages → ConversationMessage rows.
  // The legacy payload shape is { role, content, parts?, model?, metadata? }.
  interface StoredMsg {
    id?: string;
    role: string;
    content?: string;
    parts?: unknown[];
    createdAt?: string;
  }
  const stored = (source.chatPayload.messages as unknown as StoredMsg[]) ?? [];
  const metadata =
    (source.chatPayload.metadata as Record<string, unknown>) ?? {};
  const sourceProvider =
    typeof metadata.providerId === "string" ? metadata.providerId : null;
  const sourceModel =
    typeof metadata.modelId === "string" ? metadata.modelId : null;

  // Validate snapshots once
  let validSnapshotIds: string[] = [];
  if (snapshotIds.length > 0) {
    const found = await prisma.contentNode.findMany({
      where: {
        id: { in: snapshotIds },
        ownerId: userId,
        deletedAt: null,
      },
      select: { id: true },
    });
    validSnapshotIds = found.map((c) => c.id);
  }

  const messagesCreate = stored
    .filter(
      (m) =>
        m.role === "user" || m.role === "assistant" || m.role === "system",
    )
    .map((m) => ({
      role: m.role as "user" | "assistant" | "system",
      providerId: sourceProvider,
      modelId: sourceModel,
      // Use the stored parts when present (already in UIMessage shape),
      // otherwise wrap the content string as a single text part.
      parts: (m.parts && Array.isArray(m.parts) && m.parts.length > 0
        ? m.parts
        : [{ type: "text", text: m.content ?? "" }]) as never,
      textCache: m.content ?? null,
    }));

  const row = await prisma.conversation.create({
    data: {
      ownerId: userId,
      title: input.title ?? source.title ?? null,
      archivedToContentNodeId: fromId,
      messages: { create: messagesCreate },
      associations: validSnapshotIds.length
        ? {
            create: validSnapshotIds.map((contentNodeId) => ({
              contentNodeId,
              source: "manual" as const,
            })),
          }
        : undefined,
    },
    include: {
      messages: true,
      associations: true,
      archivedToContentNode: {
        select: { parent: { select: { id: true, title: true } } },
      },
    },
  });

  logger.info({
    layer: "ai",
    event: "conv.create",
    summary: `conversation promoted from content node (${messagesCreate.length} msgs)`,
    attrs: {
      conversation_id: row.id,
      promoted_from: fromId,
      message_count: messagesCreate.length,
      snapshot_count: validSnapshotIds.length,
    },
  });

  publishConversationEvent(userId, {
    type: "conversation.created",
    conversationId: row.id,
    contentNodeIds: validSnapshotIds,
    at: new Date().toISOString(),
  });

  const chatParent = row.archivedToContentNode?.parent ?? null;
  return {
    ...toSummary(row),
    // Chats serve their location: parent folder is the target unless the
    // user set an explicit one (explicit wins; inference fills the gap).
    inferredTargetFolder: chatParent
      ? { id: chatParent.id, title: chatParent.title }
      : null,
    messages: row.messages.map(toMessageView),
    associations: row.associations.map(toAssociationView),
    spend: computeSpend(row.messages),
  };
}

/**
 * Resolve the live Conversation id for a chat-type ContentNode, via the
 * `archivedToContentNodeId` back-link set during promotion. Returns null
 * when the chat was never promoted (legacy ChatPayload only) — callers
 * treat that as "no reverse-view chips to show." Ownership-gated.
 */
export async function findConversationIdByArchivedContent(
  userId: string,
  contentNodeId: string,
): Promise<string | null> {
  const conv = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION,
      ownerId: userId,
      archivedToContentNodeId: contentNodeId,
      deletedAt: null,
    },
    select: { id: true },
  });
  return conv?.id ?? null;
}

/**
 * Ensure a chat ContentNode exists that hosts this conversation, so it
 * can be opened in the full-page ChatViewer (which is keyed by a
 * ContentNode). Returns the node id.
 *
 * - If the conversation is already archive-linked to a live node, returns
 *   that node (idempotent — repeated "open in full view" reuses it).
 * - Otherwise creates a `chat` ContentNode with an empty ChatPayload and
 *   links the conversation via `archivedToContentNodeId`. ChatViewer runs
 *   conversation-first, so the empty payload is just a host shell — the
 *   live messages come from the Conversation.
 *
 * Ownership-gated.
 */
export async function ensureConversationContentNode(
  userId: string,
  conversationId: string,
  opts?: {
    /**
     * The content this chat was generated FROM (Chat Outputs & References
     * plan, WS6). When set + valid, the chat node is created as REFERENCED
     * content owned by it — `role:"referenced"` + `ownedByNoteId = owner` +
     * storage `parentId = owner's folder` — so the side chat displays nested
     * under its origin in the tree (and, via WS3, its outputs nest under the
     * chat). Omit for a standalone/full-page chat (plain primary node).
     */
    ownerContentId?: string | null;
  },
): Promise<string> {
  const conv = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION, id: conversationId, ownerId: userId, deletedAt: null },
    select: { id: true, title: true, kind: true, archivedToContentNodeId: true },
  });
  if (!conv) throw new ConversationNotFoundError(conversationId);

  // D8: Scribe transcripts stay off the tree. A session has no chat node to
  // open in the full-page viewer; its surface is the Scribe view.
  if (conv.kind === "scribe") {
    throw new ConversationInputError(
      `Conversation ${conversationId} is a Scribe session — Scribe sessions never materialize a chat ContentNode`,
    );
  }

  if (conv.archivedToContentNodeId) {
    const existing = await prisma.contentNode.findFirst({
      where: {
        id: conv.archivedToContentNodeId,
        ownerId: userId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (existing) return existing.id;
    // Link points at a deleted/missing node — fall through and re-create.
  }

  // Referenced placement under the origin content (WS6). Storage parentId
  // follows the owner's folder so path/cascade invariants hold; display
  // parentage comes from ownedByNoteId (the tree re-homes referenced content
  // under its owner). A missing/foreign owner degrades to a plain primary
  // node — never blocks chat creation.
  let referencedPlacement:
    | { role: "referenced"; ownedByNoteId: string; parentId: string | null }
    | null = null;
  if (opts?.ownerContentId) {
    const owner = await prisma.contentNode.findFirst({
      where: { id: opts.ownerContentId, ownerId: userId, deletedAt: null },
      select: { id: true, parentId: true },
    });
    if (owner) {
      referencedPlacement = {
        role: "referenced",
        ownedByNoteId: owner.id,
        parentId: owner.parentId,
      };
    }
  }

  const title = conv.title?.trim() || "Chat";
  const slug = await generateUniqueSlug(title, userId);

  const node = await prisma.contentNode.create({
    data: {
      ownerId: userId,
      title,
      slug,
      contentType: "chat",
      ...(referencedPlacement ?? {}),
      chatPayload: {
        create: {
          messages: [] as unknown as Prisma.InputJsonValue,
          metadata: {} as unknown as Prisma.InputJsonValue,
        },
      },
    },
    select: { id: true },
  });

  await prisma.conversation.update({
    where: { id: conversationId },
    data: { archivedToContentNodeId: node.id },
  });

  logger.info({
    layer: "ai",
    event: "conv.materialize",
    summary: `materialized content node for conversation ${conversationId}`,
    attrs: { conversation_id: conversationId, content_node_id: node.id },
  });

  return node.id;
}

/**
 * A chat block in `noteId` now shows this chat: give the chat a place and make
 * the note refer to it. A chat with no content node yet is filed under the
 * note; one that lives elsewhere stays there and the note's referenced content
 * lists a shortcut. Returns the chat's content node id.
 *
 * Saving the note writes the same edge (`syncWindowReferences`), and removes
 * it when the block stops showing the chat. Writing it here too means the file
 * tree can show it now, not after the next save lands.
 */
export async function showConversationInNote(
  userId: string,
  conversationId: string,
  noteId: string,
): Promise<string> {
  const note = isUuid(noteId)
    ? await prisma.contentNode.findFirst({
        where: { id: noteId, ownerId: userId, deletedAt: null },
        select: { id: true },
      })
    : null;
  if (!note) throw new ConversationInputError("The note showing this chat was not found");

  const chatNodeId = await ensureConversationContentNode(userId, conversationId, {
    ownerContentId: note.id,
  });
  if (chatNodeId !== note.id) {
    await prisma.contentLink.createMany({
      data: [{ sourceId: note.id, targetId: chatNodeId, linkType: WINDOW_REF_LINK_TYPE }],
      skipDuplicates: true,
    });
  }
  return chatNodeId;
}

/** Patch a conversation's mutable metadata (title only in Session 2). */
export async function updateConversation(
  userId: string,
  conversationId: string,
  patch: UpdateConversationPatch,
): Promise<ConversationSummary> {
  // Validate context ownership before linking — never trust a client
  // id. `null` is allowed (clears the link); a non-null id must resolve
  // to a live context owned by this user.
  if (
    "activeContextId" in patch &&
    patch.activeContextId != null
  ) {
    const owned = await prisma.chatContext.findFirst({
      where: { id: patch.activeContextId, ownerId: userId, deletedAt: null },
      select: { id: true },
    });
    if (!owned) throw new ConversationNotFoundError(patch.activeContextId);
  }

  // Validate target-folder ownership before linking (AI v3 core S3) —
  // same never-trust-a-client-id rule as contexts; must be a live folder.
  if ("targetFolderId" in patch && patch.targetFolderId != null) {
    const ownedFolder = await prisma.contentNode.findFirst({
      where: {
        id: patch.targetFolderId,
        ownerId: userId,
        deletedAt: null,
        contentType: "folder",
      },
      select: { id: true },
    });
    if (!ownedFolder) throw new ConversationNotFoundError(patch.targetFolderId);
  }

  // Ownership gate: updateMany returns count = 0 if the row doesn't
  // belong to this user, leaving the DB untouched. Then we re-read.
  const { count } = await prisma.conversation.updateMany({
    where: { ...OWNER_CONVERSATION, id: conversationId, ownerId: userId, deletedAt: null },
    data: {
      title: patch.title ?? undefined,
      // Explicit `in patch` test so `null` clears the link rather than
      // being coalesced to "no change".
      ...("activeContextId" in patch && {
        activeContextId: patch.activeContextId ?? null,
      }),
      ...("targetFolderId" in patch && {
        targetFolderId: patch.targetFolderId ?? null,
      }),
    },
  });

  if (count === 0) throw new ConversationNotFoundError(conversationId);

  const row = await prisma.conversation.findUniqueOrThrow({
    where: { id: conversationId },
    select: SUMMARY_SELECT,
  });

  // Keep the backing chat ContentNode's title in sync so the file tree
  // and workspace tabs (both ContentNode-driven) reflect the rename. Only
  // when the conversation is archive-linked and we're setting a real
  // title — never blank the node title on a null patch.
  if (row.archivedToContentNodeId && patch.title) {
    await prisma.contentNode.updateMany({
      where: { id: row.archivedToContentNodeId, ownerId: userId },
      data: { title: patch.title },
    });
  }

  publishConversationEvent(userId, {
    type: "conversation.updated",
    conversationId,
    title: row.title,
    at: new Date().toISOString(),
  });

  return toSummary(row);
}

/** Soft-delete a conversation. Messages and associations cascade via FK. */
export async function softDeleteConversation(
  userId: string,
  conversationId: string,
): Promise<void> {
  // Look up the materialized chat node (WS6) before flipping deletedAt so we
  // can retire it alongside the conversation — otherwise deleting a side chat
  // left its referenced node lingering + viewable in the tree.
  const conv = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION, id: conversationId, ownerId: userId, deletedAt: null },
    select: { id: true, archivedToContentNodeId: true },
  });
  if (!conv) throw new ConversationNotFoundError(conversationId);

  const now = new Date();
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { deletedAt: now },
  });

  // Cascade to the chat's ContentNode + the outputs it owns (WS6): deleting a
  // side chat removes it as referenced content AND takes its generated
  // outputs with it. Idempotent (deletedAt-null guard), so it composes
  // safely with the content-route cascade that calls this in the reverse
  // direction.
  if (conv.archivedToContentNodeId) {
    await prisma.contentNode.updateMany({
      where: {
        ownedByNoteId: conv.archivedToContentNodeId,
        ownerId: userId,
        deletedAt: null,
      },
      data: { deletedAt: now, deletedBy: userId },
    });
    await prisma.contentNode.updateMany({
      where: {
        id: conv.archivedToContentNodeId,
        ownerId: userId,
        deletedAt: null,
      },
      data: { deletedAt: now, deletedBy: userId },
    });
  }

  publishConversationEvent(userId, {
    type: "conversation.deleted",
    conversationId,
    at: new Date().toISOString(),
  });
}

/**
 * Update a message's parts in place (AI v3 core S4 — continuation
 * persistence). Approval resumes EXTEND an already-persisted assistant
 * message; without this, resolved approvals and post-approval content
 * evaporate on reload and the pending card resurrects. Ownership-gated
 * via the conversation join; returns false when nothing matched.
 */
export async function updateMessageParts(
  userId: string,
  conversationId: string,
  messageId: string,
  parts: unknown,
  textCache?: string | null,
  metadata?: unknown,
): Promise<boolean> {
  const { count } = await prisma.conversationMessage.updateMany({
    where: {
      id: messageId,
      conversation: { id: conversationId, ownerId: userId, deletedAt: null, ...OWNER_CONVERSATION },
    },
    data: {
      parts: parts as Prisma.InputJsonValue,
      ...(textCache !== undefined && { textCache }),
      // Continuations refresh metadata too — a turn's usage/finishReason are
      // only final on its terminal request, so the create-time snapshot must
      // not be the last word.
      ...(metadata !== undefined && {
        metadata: metadata as Prisma.InputJsonValue,
      }),
    },
  });
  return count > 0;
}

/**
 * Merge a user context-mark patch into a message's metadata
 * (CONTEXT-WINDOW-EDITOR-PLAN §4). Read → merge → write of ONE key, so a
 * continuation's metadata PATCH and a mark never race each other's keys
 * (the metadata-merge discipline from PR #222). Ownership-gated through the
 * conversation join; returns the merged marks, or null when nothing matched.
 */
export async function updateMessageContextMarks(
  userId: string,
  conversationId: string,
  messageId: string,
  patch: { add?: string[]; remove?: string[]; lineAbove?: boolean },
): Promise<ContextMarks | null> {
  const row = await prisma.conversationMessage.findFirst({
    where: {
      id: messageId,
      conversation: { id: conversationId, ownerId: userId, deletedAt: null, ...OWNER_CONVERSATION },
    },
    select: { id: true, metadata: true },
  });
  if (!row) return null;
  const metadata =
    row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  const current = readContextMarks({ metadata } as unknown as UIMessage);
  const merged = mergeContextMarks(current, patch);
  const next: Record<string, unknown> = { ...metadata };
  if (Object.keys(merged).length === 0) delete next[CONTEXT_MARKS_KEY];
  else next[CONTEXT_MARKS_KEY] = merged;
  await prisma.conversationMessage.update({
    where: { id: row.id },
    data: { metadata: next as unknown as Prisma.InputJsonValue },
    select: { id: true },
  });
  return merged;
}

/**
 * Append a message to a conversation.
 *
 * Verifies ownership before inserting. Bumps the conversation's
 * `updatedAt` (sidebar tab ordering) and stamps `lastMessageAt` — the
 * activity clock Scribe's session stream and idle-segmentation read
 * (SCRIBE-PLAN §2 P2).
 */
export async function appendMessage(
  userId: string,
  conversationId: string,
  message: AppendMessageInput,
): Promise<ConversationMessageView> {
  // Ownership gate. Use findFirst + select to keep it cheap.
  const conversation = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION, id: conversationId, ownerId: userId, deletedAt: null },
    select: { id: true },
  });

  if (!conversation) throw new ConversationNotFoundError(conversationId);

  const now = new Date();
  const [created] = await prisma.$transaction([
    prisma.conversationMessage.create({
      data: {
        id: message.id,
        conversationId,
        role: message.role,
        providerId: message.providerId ?? null,
        modelId: message.modelId ?? null,
        // Prisma's JSON input type is intentionally narrow; cast via unknown.
        parts: message.parts as unknown as Prisma.InputJsonValue,
        textCache: message.textCache ?? null,
        parentId: message.parentId ?? null,
        metadata: message.metadata
          ? (message.metadata as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      },
    }),
    prisma.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: now, lastMessageAt: now },
      select: { id: true },
    }),
  ]);

  publishConversationEvent(userId, {
    type: "message.appended",
    conversationId,
    providerId: message.providerId ?? null,
    modelId: message.modelId ?? null,
    at: new Date().toISOString(),
  });

  return toMessageView(created);
}

/**
 * Fork (branch) a conversation into a new one. Copies the source's
 * non-hidden messages — all of them, or up to and including
 * `uptoMessageId` — into a fresh Conversation, and mirrors the source's
 * associations as `snapshot` rows so the branch surfaces alongside the
 * original in the same content's sidebar.
 *
 * Use cases: explore an alternate direction from a point in the chat
 * without disturbing the original thread.
 *
 * Returns the new conversation's id. Ownership-gated.
 */
export async function forkConversation(
  userId: string,
  sourceConversationId: string,
  uptoMessageId?: string,
): Promise<string> {
  const source = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION, id: sourceConversationId, ownerId: userId, deletedAt: null },
    select: {
      id: true,
      title: true,
      kind: true,
      associations: { select: { contentNodeId: true } },
    },
  });
  if (!source) throw new ConversationNotFoundError(sourceConversationId);

  // Resolve the cutoff timestamp (inclusive) when a message anchor is given.
  let cutoff: Date | null = null;
  if (uptoMessageId) {
    const anchor = await prisma.conversationMessage.findFirst({
      where: { id: uptoMessageId, conversationId: sourceConversationId },
      select: { createdAt: true },
    });
    cutoff = anchor?.createdAt ?? null;
  }

  const sourceMessages = await prisma.conversationMessage.findMany({
    where: {
      conversationId: sourceConversationId,
      isHidden: false,
      ...(cutoff ? { createdAt: { lte: cutoff } } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: {
      role: true,
      providerId: true,
      modelId: true,
      parts: true,
      textCache: true,
      // Turn metadata (usage, model route, diagnostics) — dropping it here
      // silently stripped every forked turn of its self-describing record.
      metadata: true,
      createdAt: true,
    },
  });

  const baseTitle = source.title?.trim() || "Chat";
  const forkTitle =
    baseTitle.length > 240 ? baseTitle.slice(0, 240) : baseTitle;

  // Estimated byte size of the parts JSON we're about to write — a useful
  // signal in error logs when an Insert blows past timeouts (typically
  // very long conversations with image attachments). Cheap upper bound:
  // a JSON.stringify cost is paid by Prisma anyway.
  const partsBytes = sourceMessages.reduce(
    (sum, m) => sum + JSON.stringify(m.parts ?? "").length,
    0,
  );

  let created: { id: string };
  try {
    created = await prisma.conversation.create({
      data: {
        ownerId: userId,
        // A branch is the same kind as its source and records where it came
        // from (SCRIBE-PLAN §2 P1: lineage is set by delegation and forks).
        kind: source.kind,
        parentConversationId: source.id,
        title: `${forkTitle} (branch)`.slice(0, 255),
        // The copied turns keep their original timestamps, so the branch's
        // activity clock is its newest copied message (null for an empty
        // branch) rather than the moment of forking.
        lastMessageAt: sourceMessages.at(-1)?.createdAt ?? null,
        messages: {
          create: sourceMessages.map((m) => ({
            role: m.role,
            providerId: m.providerId,
            modelId: m.modelId,
            parts: m.parts as unknown as Prisma.InputJsonValue,
            textCache: m.textCache,
            metadata:
              m.metadata === null
                ? Prisma.JsonNull
                : (m.metadata as unknown as Prisma.InputJsonValue),
          })),
        },
        associations: source.associations.length
          ? {
              create: source.associations.map((a) => ({
                contentNodeId: a.contentNodeId,
                source: "snapshot" as const,
              })),
            }
          : undefined,
      },
      select: { id: true },
    });
  } catch (error) {
    // Re-throw after attaching diagnostic attrs so the route handler's
    // catch sees them in the error log. Without this, prod failures
    // surface as "Fork failed" with no context about size or shape.
    logger.warn({
      layer: "ai",
      event: "conv.fork.create_failed",
      summary: `Prisma create threw during fork of ${sourceConversationId}`,
      attrs: {
        source_id: sourceConversationId,
        message_count: sourceMessages.length,
        parts_bytes_estimate: partsBytes,
        association_count: source.associations.length,
        upto: uptoMessageId ?? "none",
      },
      error,
    });
    throw error;
  }

  logger.info({
    layer: "ai",
    event: "conv.fork",
    summary: `forked conversation ${sourceConversationId} → ${created.id}`,
    attrs: {
      source_id: sourceConversationId,
      new_id: created.id,
      message_count: sourceMessages.length,
      parts_bytes_estimate: partsBytes,
      upto: uptoMessageId ?? "none",
    },
  });

  publishConversationEvent(userId, {
    type: "conversation.created",
    conversationId: created.id,
    contentNodeIds: source.associations.map((a) => a.contentNodeId),
    at: new Date().toISOString(),
  });

  return created.id;
}

/**
 * Soft-hide a message and everything created after it (edit / regenerate
 * supersession). Implements the reconcile model: after hiding, the
 * conversation's non-hidden rows match the client's truncated view, and
 * the new branch is appended via `appendMessage`.
 *
 * `inclusive` controls whether the anchor message itself is hidden:
 *   - edit a user message → inclusive (the old user turn is replaced)
 *   - regenerate an assistant message → inclusive (the old answer is replaced)
 *
 * Returns the number of rows hidden. Ownership-gated; unknown ids no-op.
 */
export async function hideMessagesFrom(
  userId: string,
  conversationId: string,
  fromMessageId: string,
  inclusive: boolean,
): Promise<number> {
  const conversation = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION, id: conversationId, ownerId: userId, deletedAt: null },
    select: { id: true },
  });
  if (!conversation) throw new ConversationNotFoundError(conversationId);

  const anchor = await prisma.conversationMessage.findFirst({
    where: { id: fromMessageId, conversationId },
    select: { createdAt: true },
  });
  if (!anchor) return 0; // unknown / already-gone anchor — nothing to do

  const { count } = await prisma.conversationMessage.updateMany({
    where: {
      conversationId,
      isHidden: false,
      OR: [
        { createdAt: { gt: anchor.createdAt } },
        ...(inclusive ? [{ id: fromMessageId }] : []),
      ],
    },
    data: { isHidden: true },
  });

  return count;
}

// ────────────────────────────────────────────────────────────────────────────
// Mapping helpers (Date → ISO string boundary)
// ────────────────────────────────────────────────────────────────────────────

type ConversationRow = {
  id: string;
  title: string | null;
  kind: ConversationSummary["kind"];
  parentConversationId: string | null;
  archivedToContentNodeId: string | null;
  activeContextId: string | null;
  targetFolderId: string | null;
  targetFolder?: { title: string | null } | null;
  createdAt: Date;
  updatedAt: Date;
  lastMessageAt: Date | null;
};

function toSummary(row: ConversationRow): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    parentConversationId: row.parentConversationId,
    archivedToContentNodeId: row.archivedToContentNodeId,
    activeContextId: row.activeContextId,
    targetFolderId: row.targetFolderId,
    targetFolderTitle: row.targetFolder?.title ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    // The real column; a chat with no messages yet reports its updatedAt so
    // the field is always a timestamp for consumers that sort or format it.
    lastMessageAt: (row.lastMessageAt ?? row.updatedAt).toISOString(),
  };
}

type MessageRow = {
  id: string;
  role: ConversationMessageView["role"];
  providerId: string | null;
  modelId: string | null;
  parts: unknown;
  textCache: string | null;
  parentId: string | null;
  isHidden: boolean;
  metadata: unknown;
  createdAt: Date;
};

function toMessageView(row: MessageRow): ConversationMessageView {
  return {
    id: row.id,
    role: row.role,
    providerId: row.providerId,
    modelId: row.modelId,
    parts: row.parts,
    textCache: row.textCache,
    parentId: row.parentId,
    isHidden: row.isHidden,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
  };
}

type AssociationRow = {
  conversationId: string;
  contentNodeId: string;
  source: ConversationAssociationView["source"];
  lastReferencedAt: Date;
  referenceCount: number;
  createdAt: Date;
};

function toAssociationView(row: AssociationRow): ConversationAssociationView {
  return {
    conversationId: row.conversationId,
    contentNodeId: row.contentNodeId,
    source: row.source,
    lastReferencedAt: row.lastReferencedAt.toISOString(),
    referenceCount: row.referenceCount,
    createdAt: row.createdAt.toISOString(),
  };
}
