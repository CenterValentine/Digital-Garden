-- CreateEnum
CREATE TYPE "AuthTokenPurpose" AS ENUM ('email_verify', 'password_reset');

-- CreateEnum
CREATE TYPE "EmailCategory" AS ENUM ('account', 'notification', 'invite', 'owner_alert', 'test');

-- CreateEnum
CREATE TYPE "EmailDeliveryStatus" AS ENUM ('skipped', 'failed', 'sent', 'delivered', 'bounced', 'complained');

-- CreateEnum
CREATE TYPE "EmailSuppressionReason" AS ENUM ('hard_bounce', 'complaint', 'unsubscribe');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerifiedAt" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "AuthToken" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "purpose" "AuthTokenPurpose" NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "usedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserDevice" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "deviceHash" CHAR(64) NOT NULL,
    "userAgent" VARCHAR(512),
    "firstSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailDelivery" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "category" "EmailCategory" NOT NULL,
    "kind" VARCHAR(100) NOT NULL,
    "toAddress" VARCHAR(255) NOT NULL,
    "recipientUserId" UUID,
    "triggeredByUserId" UUID,
    "eventId" UUID,
    "status" "EmailDeliveryStatus" NOT NULL,
    "failureKind" VARCHAR(20),
    "providerCode" VARCHAR(60),
    "reason" VARCHAR(500),
    "providerMessageId" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "EmailDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailSuppression" (
    "address" VARCHAR(255) NOT NULL,
    "reason" "EmailSuppressionReason" NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailSuppression_pkey" PRIMARY KEY ("address")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuthToken_tokenHash_key" ON "AuthToken"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthToken_userId_purpose_idx" ON "AuthToken"("userId", "purpose");

-- CreateIndex
CREATE INDEX "AuthToken_expiresAt_idx" ON "AuthToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserDevice_userId_deviceHash_key" ON "UserDevice"("userId", "deviceHash");

-- CreateIndex
CREATE UNIQUE INDEX "EmailDelivery_providerMessageId_key" ON "EmailDelivery"("providerMessageId");

-- CreateIndex
CREATE INDEX "EmailDelivery_triggeredByUserId_createdAt_idx" ON "EmailDelivery"("triggeredByUserId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailDelivery_toAddress_createdAt_idx" ON "EmailDelivery"("toAddress", "createdAt");

-- CreateIndex
CREATE INDEX "EmailDelivery_category_kind_createdAt_idx" ON "EmailDelivery"("category", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "EmailDelivery_status_createdAt_idx" ON "EmailDelivery"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailDelivery_eventId_toAddress_key" ON "EmailDelivery"("eventId", "toAddress");

-- AddForeignKey
ALTER TABLE "AuthToken" ADD CONSTRAINT "AuthToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDevice" ADD CONSTRAINT "UserDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: Google verifies the address before it signs anyone in
-- (the callback rejects email_verified=false), so every user with a Google
-- account already proved they read it. Password-only users stay unverified.
UPDATE "User" u
SET "emailVerifiedAt" = u."createdAt"
WHERE u."emailVerifiedAt" IS NULL
  AND EXISTS (
    SELECT 1 FROM "Account" a
    WHERE a."userId" = u."id" AND a."provider" = 'google'
  );
