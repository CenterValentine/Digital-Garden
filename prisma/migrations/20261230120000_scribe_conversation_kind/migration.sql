-- Scribe is a conversation kind, not a mode (SCRIBE-PLAN.md §2 P1). Additive:
-- a kind discriminator (every existing row stays note_chat), a self-referential
-- lineage link for delegation/forks, and a real last-activity clock.

-- CreateEnum
CREATE TYPE "ConversationKind" AS ENUM ('note_chat', 'scribe');

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "kind" "ConversationKind" NOT NULL DEFAULT 'note_chat',
ADD COLUMN     "lastMessageAt" TIMESTAMPTZ(6),
ADD COLUMN     "parentConversationId" UUID;

-- CreateIndex
CREATE INDEX "Conversation_ownerId_kind_lastMessageAt_idx" ON "Conversation"("ownerId", "kind", "lastMessageAt");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_parentConversationId_fkey" FOREIGN KEY ("parentConversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: lastMessageAt = the newest message's createdAt (null for empty chats).
UPDATE "Conversation" c SET "lastMessageAt" = (SELECT MAX(m."createdAt") FROM "ConversationMessage" m WHERE m."conversationId" = c.id);
