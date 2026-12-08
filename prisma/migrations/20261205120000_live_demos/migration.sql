-- AlterEnum
ALTER TYPE "ContentType" ADD VALUE 'demo';

-- CreateTable
CREATE TABLE "DemoPayload" (
    "contentId" UUID NOT NULL,
    "slug" VARCHAR(63) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'draft',
    "expiresAt" TIMESTAMPTZ(6),
    "siteRootId" UUID,
    "currentReleaseId" UUID,
    "source" JSONB NOT NULL DEFAULT '{}',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "publishedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "DemoPayload_pkey" PRIMARY KEY ("contentId")
);

-- CreateTable
CREATE TABLE "DemoRelease" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "demoId" UUID NOT NULL,
    "manifest" JSONB NOT NULL,
    "fileCount" INTEGER NOT NULL,
    "totalBytes" INTEGER NOT NULL,
    "publishedBy" VARCHAR(16) NOT NULL,
    "preflight" JSONB NOT NULL DEFAULT '{}',
    "publishedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemoRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoPreviewToken" (
    "token" VARCHAR(64) NOT NULL,
    "demoId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemoPreviewToken_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "DemoEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "demoId" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "path" VARCHAR(512),
    "visitorId" VARCHAR(64),
    "ipHash" VARCHAR(64),
    "outcome" VARCHAR(16) NOT NULL,
    "reason" VARCHAR(255),
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemoEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DemoPayload_slug_key" ON "DemoPayload"("slug");

-- CreateIndex
CREATE INDEX "DemoPayload_siteRootId_idx" ON "DemoPayload"("siteRootId");

-- CreateIndex
CREATE INDEX "DemoRelease_demoId_publishedAt_idx" ON "DemoRelease"("demoId", "publishedAt");

-- CreateIndex
CREATE INDEX "DemoPreviewToken_expiresAt_idx" ON "DemoPreviewToken"("expiresAt");

-- CreateIndex
CREATE INDEX "DemoEvent_demoId_at_idx" ON "DemoEvent"("demoId", "at");

-- AddForeignKey
ALTER TABLE "DemoPayload" ADD CONSTRAINT "DemoPayload_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoPayload" ADD CONSTRAINT "DemoPayload_siteRootId_fkey" FOREIGN KEY ("siteRootId") REFERENCES "ContentNode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRelease" ADD CONSTRAINT "DemoRelease_demoId_fkey" FOREIGN KEY ("demoId") REFERENCES "DemoPayload"("contentId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoPreviewToken" ADD CONSTRAINT "DemoPreviewToken_demoId_fkey" FOREIGN KEY ("demoId") REFERENCES "DemoPayload"("contentId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoEvent" ADD CONSTRAINT "DemoEvent_demoId_fkey" FOREIGN KEY ("demoId") REFERENCES "DemoPayload"("contentId") ON DELETE CASCADE ON UPDATE CASCADE;
