/**
 * Conversations module — barrel export.
 *
 * Import surface for the AI conversation entity (Session 2 of the AI
 * chat revamp plan). Server-only.
 */

export type {
  AppendMessageInput,
  Conversation,
  ConversationAssociation,
  ConversationAssociationSource,
  ConversationAssociationView,
  ConversationDetail,
  ConversationKind,
  ConversationMessage,
  ConversationMessageView,
  ConversationSummary,
  ChatMessageRole,
  CreateConversationInput,
  ListConversationsOptions,
  SeedMessageInput,
  UpdateConversationPatch,
} from "./types";

export { CONVERSATION_KINDS, isConversationKind } from "./types";

export {
  ConversationInputError,
  ConversationNotFoundError,
  appendMessage,
  updateMessageParts,
  updateMessageContextMarks,
  createConversation,
  ensureConversationContentNode,
  findConversationIdByArchivedContent,
  forkConversation,
  getConversation,
  hideMessagesFrom,
  listConversations,
  showConversationInNote,
  softDeleteConversation,
  updateConversation,
} from "./service";

export {
  CONVERSATION_AUTO_ASSOC_CAP,
  addAutoAssociation,
  addManualAssociation,
  listAssociations,
  listConversationsByContent,
  removeAssociation,
} from "./associations";
