-- CreateEnum
CREATE TYPE "N8nAccountStatus" AS ENUM ('active', 'disabled');

-- CreateTable
CREATE TABLE "N8nAccount" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "n8nUserId" VARCHAR(64) NOT NULL,
    "n8nEmail" VARCHAR(255) NOT NULL,
    "secretsEnc" TEXT NOT NULL,
    "secretsKeyId" VARCHAR(16) NOT NULL,
    "apiKeyId" VARCHAR(64),
    "apiKeyExpiresAt" TIMESTAMPTZ(6),
    "status" "N8nAccountStatus" NOT NULL DEFAULT 'active',
    "disabledAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "N8nAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "N8nAccount_userId_key" ON "N8nAccount"("userId");

-- CreateIndex
CREATE INDEX "N8nAccount_status_idx" ON "N8nAccount"("status");

-- AddForeignKey
ALTER TABLE "N8nAccount" ADD CONSTRAINT "N8nAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

