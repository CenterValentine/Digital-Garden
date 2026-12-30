-- CreateTable
CREATE TABLE "SiteDesign" (
    "tenantId" UUID NOT NULL,
    "liveVersionId" UUID,
    "brand" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "SiteDesign_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "SiteTheme" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "startingTheme" VARCHAR(40) NOT NULL,
    "draft" JSONB NOT NULL DEFAULT '{}',
    "draftRevision" INTEGER NOT NULL DEFAULT 1,
    "previewedRevision" INTEGER,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "SiteTheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteThemeVersion" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "themeId" UUID NOT NULL,
    "content" JSONB NOT NULL,
    "publishedBy" VARCHAR(16) NOT NULL,
    "publishedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteThemeVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteThemeImage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "storageKey" VARCHAR(512) NOT NULL,
    "contentType" VARCHAR(64) NOT NULL,
    "size" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "sha256" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteThemeImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SitePreviewToken" (
    "token" VARCHAR(64) NOT NULL,
    "themeId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SitePreviewToken_pkey" PRIMARY KEY ("token")
);

-- CreateIndex
CREATE INDEX "SiteDesign_liveVersionId_idx" ON "SiteDesign"("liveVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "SiteTheme_tenantId_name_key" ON "SiteTheme"("tenantId", "name");

-- CreateIndex
CREATE INDEX "SiteThemeVersion_themeId_publishedAt_idx" ON "SiteThemeVersion"("themeId", "publishedAt");

-- CreateIndex
CREATE INDEX "SiteThemeImage_tenantId_idx" ON "SiteThemeImage"("tenantId");

-- CreateIndex
CREATE INDEX "SitePreviewToken_themeId_idx" ON "SitePreviewToken"("themeId");

-- CreateIndex
CREATE INDEX "SitePreviewToken_expiresAt_idx" ON "SitePreviewToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "SiteDesign" ADD CONSTRAINT "SiteDesign_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteDesign" ADD CONSTRAINT "SiteDesign_liveVersionId_fkey" FOREIGN KEY ("liveVersionId") REFERENCES "SiteThemeVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteTheme" ADD CONSTRAINT "SiteTheme_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteThemeVersion" ADD CONSTRAINT "SiteThemeVersion_themeId_fkey" FOREIGN KEY ("themeId") REFERENCES "SiteTheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteThemeImage" ADD CONSTRAINT "SiteThemeImage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SitePreviewToken" ADD CONSTRAINT "SitePreviewToken_themeId_fkey" FOREIGN KEY ("themeId") REFERENCES "SiteTheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;

