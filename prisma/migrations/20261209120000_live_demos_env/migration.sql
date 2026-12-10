-- AlterEnum
ALTER TYPE "ContentType" ADD VALUE 'env';

-- AlterEnum
ALTER TYPE "EmailCategory" ADD VALUE 'demo';

-- AlterTable
ALTER TABLE "DemoEvent" ADD COLUMN     "dedupeKey" VARCHAR(128),
ADD COLUMN     "latencyMs" INTEGER;

-- CreateTable
CREATE TABLE "EnvPayload" (
    "contentId" UUID NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "names" TEXT[],
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "EnvPayload_pkey" PRIMARY KEY ("contentId")
);

-- CreateIndex
CREATE UNIQUE INDEX "DemoEvent_demoId_dedupeKey_key" ON "DemoEvent"("demoId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "EnvPayload" ADD CONSTRAINT "EnvPayload_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

