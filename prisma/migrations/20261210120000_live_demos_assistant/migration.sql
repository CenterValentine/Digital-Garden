-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "demoId" UUID,
ADD COLUMN     "expiresAt" TIMESTAMPTZ(6),
ADD COLUMN     "visitorId" VARCHAR(64);

-- AlterTable
ALTER TABLE "DemoEvent" ADD COLUMN     "costUsd" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "Conversation_demoId_updatedAt_idx" ON "Conversation"("demoId", "updatedAt");

-- CreateIndex
CREATE INDEX "Conversation_expiresAt_idx" ON "Conversation"("expiresAt");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_demoId_fkey" FOREIGN KEY ("demoId") REFERENCES "DemoPayload"("contentId") ON DELETE CASCADE ON UPDATE CASCADE;
