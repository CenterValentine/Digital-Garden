-- CreateTable
CREATE TABLE "PlatformSetting" (
    "key" VARCHAR(120) NOT NULL,
    "value" JSONB NOT NULL,
    "updatedById" UUID,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SandboxUsage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "purpose" VARCHAR(32) NOT NULL,
    "userId" UUID,
    "demoId" UUID,
    "durationMs" INTEGER NOT NULL,
    "memoryMb" INTEGER NOT NULL,
    "vcpus" INTEGER NOT NULL,
    "activeCpuMs" INTEGER,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "costMicroUsd" INTEGER NOT NULL,
    "outcome" VARCHAR(16) NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SandboxUsage_at_idx" ON "SandboxUsage"("at");
