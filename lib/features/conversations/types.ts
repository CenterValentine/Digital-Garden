/**
 * Conversation Domain Types
 *
 * Session 2 scope: types for create / get / list / append. Association
 * CRUD, archive-to-ContentNode, and edit/branch lineage land in later
 * sessions (S4 + S5) — placeholders are wired but not yet exposed.
 */

import type {
  Conversation,
  ConversationMessage,
  ConversationAssociation,
  ChatMessageRole,
  ConversationAssociationSource,
  ConversationKind,
} from "@/lib/database/generated/prisma";

// Re-export the generated types so consumers import from one place.
export type {
  Conversation,
  ConversationMessage,
  ConversationAssociation,
  ChatMessageRole,
  ConversationAssociationSource,
  ConversationKind,
};

/**
 * The two conversation kinds, as a runtime list for validation at the API
 * boundary (the Prisma enum is a type + value object; this is the ordered
 * tuple routes check a query param against).
 */
export const CONVERSATION_KINDS = ["note_chat", "scribe"] as const;

export function isConversationKind(value: unknown): value is ConversationKind {
  return (
    typeof value === "string" &&
    (CONVERSATION_KINDS as readonly string[]).includes(value)
  );
}

/** Conversation returned to API consumers (without internal-only fields). */
export interface ConversationSummary {
  id: string;
  title: string | null;
  /**
   * What this conversation IS (SCRIBE-PLAN §2 P1): `note_chat` lives in the
   * tree; `scribe` lives above it and never materializes a chat node.
   */
  kind: ConversationKind;
  /**
   * The conversation this one was started from — a Scribe session for a
   * delegated child chat (P5), the source for a fork. Null for roots.
   */
  parentConversationId: string | null;
  archivedToContentNodeId: string | null;
  /** Selected custom-instruction context for this chat, or null. */
  activeContextId: string | null;
  /** Target folder (AI v3 core S3) — inputs/outputs/grounding follow it. */
  targetFolderId: string | null;
  /** Display title of the target folder (joined) — null when untargeted. */
  targetFolderTitle: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * When the newest message was appended (`Conversation.lastMessageAt`,
   * written by `appendMessage`). Falls back to `updatedAt` for a chat with
   * no messages yet, so the field is always a timestamp.
   */
  lastMessageAt: string;
}

/** Full conversation with messages + associations. */
export interface ConversationDetail extends ConversationSummary {
  messages: ConversationMessageView[];
  associations: ConversationAssociationView[];
  /**
   * The chat node's LOCATION (its parent folder) — null when the chat is
   * placeless (sidebar panel, browser). Chats serve their location: with
   * no explicit target this IS the target; with an explicit target that
   * differs, surfaces render a mismatch warning (S4a) so a forgotten
   * override is visible instead of silently misdirecting output.
   */
  inferredTargetFolder: { id: string; title: string | null } | null;
  /**
   * Cumulative estimated spend across the conversation's visible
   * assistant turns (cost metering). `usd` sums persisted write-time
   * costs; `unpricedTurns` counts turns whose model had no price entry
   * (excluded from the sum — surfaced so the total is honest).
   */
  spend: { usd: number; pricedTurns: number; unpricedTurns: number };
}

export interface ConversationMessageView {
  id: string;
  role: ChatMessageRole;
  providerId: string | null;
  modelId: string | null;
  parts: unknown;
  textCache: string | null;
  parentId: string | null;
  isHidden: boolean;
  metadata: unknown;
  createdAt: string;
}

export interface ConversationAssociationView {
  conversationId: string;
  contentNodeId: string;
  source: ConversationAssociationSource;
  lastReferencedAt: string;
  referenceCount: number;
  createdAt: string;
  /**
   * Enriched display fields, populated by `listAssociations` (which
   * joins the content node). Absent on views returned by the write
   * paths (`addManualAssociation`/`addAutoAssociation`) — those return
   * the bare association row.
   */
  contentTitle?: string | null;
  contentType?: string | null;
  /** True when the joined content node is soft-deleted (chip renders dimmed). */
  contentDeleted?: boolean;
}

/**
 * The first user turn of a delegated chat (SCRIBE-PLAN §2 P5): the charter-
 * style handoff Scribe writes into the child so it does not re-locate.
 * Appended in the same transaction as the conversation row.
 */
export interface SeedMessageInput {
  text: string;
  /** Stored verbatim on the message — e.g. `seededBy: { conversationId }`. */
  metadata?: Record<string, unknown>;
}

/** Input to `createConversation`. */
export interface CreateConversationInput {
  title?: string | null;
  /**
   * Conversation kind (SCRIBE-PLAN §2 P1). Defaults to `note_chat`. A
   * `scribe` session lives above the tree: it refuses
   * `originContentNodeId` / `fromContentNodeId` (D8 — no chat ContentNode).
   */
  kind?: ConversationKind;
  /**
   * Lineage (P5): the conversation this one is delegated from. Must be a
   * live conversation owned by the caller — validated, never trusted.
   */
  parentConversationId?: string;
  /**
   * Create-time target binding (F3): the folder this chat operates in.
   * Must be a live folder owned by the caller. Before Scribe this was only
   * ever set by a later PATCH from the target-folder picker.
   */
  targetFolderId?: string;
  /**
   * Seed the chat with one user turn (P5 delegation handoff). Written in
   * the same transaction as the row; sets `lastMessageAt`.
   */
  seedMessage?: SeedMessageInput;
  /**
   * Initial snapshot association: content nodes open at conversation
   * creation time. Each id becomes a `source: snapshot` row. Deduplicated.
   * Invalid ids are silently dropped (not owned by user / deleted /
   * not found) — by design; the picker shouldn't break on stale state.
   */
  snapshotContentNodeIds?: string[];
  /**
   * Optional: promote an archived `chat`-type ContentNode into a live
   * Conversation. When set, the service copies the ChatPayload's
   * messages into ConversationMessage rows and links the conversation
   * back to the ContentNode via `archivedToContentNodeId`. Idempotent:
   * if a Conversation already points back at this ContentNode, that
   * existing conversation is reused (no duplicate copy).
   */
  fromContentNodeId?: string;
  /**
   * The content this chat is being started FROM (Chat Outputs & References
   * plan, WS6). When set, the new conversation is eagerly materialized as a
   * referenced `chat` ContentNode nested under that origin (see
   * `ensureConversationContentNode`) — so every side chat appears under the
   * content it was generated from. Ignored on the promotion path.
   */
  originContentNodeId?: string;
}

/** Input to `appendMessage`. */
export interface AppendMessageInput {
  role: ChatMessageRole;
  providerId?: string | null;
  modelId?: string | null;
  /** AI SDK v6 UIMessage parts[] shape — stored verbatim. */
  parts: unknown;
  textCache?: string | null;
  metadata?: Record<string, unknown> | null;
  /** Optional explicit id — defaults to db-generated UUID. */
  id?: string;
  /**
   * Optional parent message id for edit/branch lineage. Session 5 wires
   * this; for now callers leave it undefined.
   */
  parentId?: string | null;
}

/** Options for listing a user's conversations. */
export interface ListConversationsOptions {
  /**
   * Restrict to one conversation kind. **Omitted means `note_chat`** — every
   * pre-Scribe caller (sidebar tabs, the picker, folder history, the MCP
   * chat search) keeps seeing only note chats without passing anything;
   * Scribe's session stream passes `"scribe"` explicitly. Scribe lists are
   * ordered by `lastMessageAt desc` (nulls last), note chats by `updatedAt`.
   */
  kind?: ConversationKind;
  /**
   * Restrict to conversations associated with any of these content
   * nodes (e.g. the currently-open panel set). When omitted, returns
   * all of the user's conversations.
   */
  forContentNodeIds?: string[];
  /**
   * Text match against the title OR any visible message's plaintext
   * (`ConversationMessage.textCache`), case-insensitive. The MCP
   * `garden_chats_search` tool and the chat list share this
   * (MCP-DATABASE-REACH-PLAN §2.1). No denormalised column: the message
   * text is already kept per message, and a single-owner garden's chat
   * count is small enough for the subquery.
   */
  query?: string;
  /**
   * Restrict to conversations whose target folder is this node — the
   * "chats of this folder" history view (AI v3 core S3).
   */
  targetFolderId?: string;
  /** Cursor: conversation id to start after (sorted by updatedAt desc). */
  cursor?: string;
  /** Page size. Default 25, max 100. */
  limit?: number;
}

/** Patch shape for `updateConversation`. */
export interface UpdateConversationPatch {
  title?: string | null;
  /**
   * Selected custom-instruction context id, or null to clear. Ownership
   * is validated server-side before the link is written.
   */
  activeContextId?: string | null;
  targetFolderId?: string | null;
}
