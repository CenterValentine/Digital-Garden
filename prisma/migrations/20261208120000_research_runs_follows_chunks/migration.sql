-- CreateTable
CREATE TABLE "ResearchRun" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
    "question" TEXT NOT NULL,
    "scopeId" VARCHAR(60),
    "folderId" UUID,
    "progress" JSONB NOT NULL DEFAULT '[]',
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "finishedAt" TIMESTAMPTZ(6),

    CONSTRAINT "ResearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchFollow" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "contentId" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "query" JSONB NOT NULL,
    "seenKeys" TEXT[],
    "newKeys" TEXT[],
    "lastCheckedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ResearchFollow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkChunk" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "contentId" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "section" VARCHAR(300),
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResearchRun_ownerId_createdAt_idx" ON "ResearchRun"("ownerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchFollow_contentId_key" ON "ResearchFollow"("contentId");

-- CreateIndex
CREATE INDEX "ResearchFollow_ownerId_idx" ON "ResearchFollow"("ownerId");

-- CreateIndex
CREATE INDEX "ResearchFollow_lastCheckedAt_idx" ON "ResearchFollow"("lastCheckedAt");

-- CreateIndex
CREATE INDEX "WorkChunk_ownerId_idx" ON "WorkChunk"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkChunk_contentId_ordinal_key" ON "WorkChunk"("contentId", "ordinal");

-- AddForeignKey
ALTER TABLE "ResearchRun" ADD CONSTRAINT "ResearchRun_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchFollow" ADD CONSTRAINT "ResearchFollow_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchFollow" ADD CONSTRAINT "ResearchFollow_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkChunk" ADD CONSTRAINT "WorkChunk_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkChunk" ADD CONSTRAINT "WorkChunk_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

