-- CreateTable
CREATE TABLE "ContentChatLink" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "contentId" UUID NOT NULL,
    "vendor" VARCHAR(24) NOT NULL,
    "chatKey" VARCHAR(64) NOT NULL DEFAULT '',
    "url" TEXT,
    "clientName" VARCHAR(80),
    "source" VARCHAR(24) NOT NULL,
    "firstAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentChatLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContentChatLink_userId_contentId_lastAt_idx" ON "ContentChatLink"("userId", "contentId", "lastAt");

-- CreateIndex
CREATE INDEX "ContentChatLink_contentId_idx" ON "ContentChatLink"("contentId");

-- CreateIndex
CREATE UNIQUE INDEX "ContentChatLink_userId_contentId_vendor_chatKey_key" ON "ContentChatLink"("userId", "contentId", "vendor", "chatKey");

-- AddForeignKey
ALTER TABLE "ContentChatLink" ADD CONSTRAINT "ContentChatLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentChatLink" ADD CONSTRAINT "ContentChatLink_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

