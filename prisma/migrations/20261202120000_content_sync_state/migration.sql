-- File Provider sync cursor (docs/notes-feature/work-tracking/FILE-PROVIDER-SYNC-API.md D1, D2).
--
-- ContentSyncState holds each node's position in one monotonic sequence. ONLY the
-- triggers below write it, so none of the app's write sites, raw SQL, scripts or
-- Hocuspocus can change content without moving the cursor. ContentSyncPurge
-- records hard deletes so sync clients learn of purges.
--
-- Prisma does not model sequences, functions or triggers; they live only here.
-- `prisma db push` alone will NOT create them: run `migrate deploy` (db:local:bootstrap does).
-- `pnpm sync:check` asserts every synced table has its triggers in this folder.

-- CreateTable
CREATE TABLE "ContentSyncState" (
    "contentId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "syncSeq" BIGINT NOT NULL,
    "changedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentSyncState_pkey" PRIMARY KEY ("contentId")
);

-- CreateTable
CREATE TABLE "ContentSyncPurge" (
    "contentId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "syncSeq" BIGINT NOT NULL,
    "purgedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentSyncPurge_pkey" PRIMARY KEY ("contentId")
);

-- CreateIndex
CREATE INDEX "ContentSyncState_ownerId_syncSeq_idx" ON "ContentSyncState"("ownerId", "syncSeq");

-- CreateIndex
CREATE INDEX "ContentSyncPurge_ownerId_syncSeq_idx" ON "ContentSyncPurge"("ownerId", "syncSeq");

-- CreateIndex
CREATE INDEX "ContentSyncPurge_purgedAt_idx" ON "ContentSyncPurge"("purgedAt");

-- AddForeignKey
ALTER TABLE "ContentSyncState" ADD CONSTRAINT "ContentSyncState_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One monotonic sequence for every change, across all owners.
CREATE SEQUENCE "content_sync_seq" AS BIGINT;

-- Backfill: every existing node gets a position (oldest change first), BEFORE the
-- triggers exist so the backfill doesn't fire them.
INSERT INTO "ContentSyncState" ("contentId", "ownerId", "syncSeq", "changedAt")
SELECT s.id, s."ownerId", nextval('content_sync_seq'), s."updatedAt"
FROM (SELECT id, "ownerId", "updatedAt" FROM "ContentNode" ORDER BY "updatedAt", id) AS s;

-- Move one node to the newest sync position. Shared by every trigger below.
CREATE FUNCTION content_sync_bump(target UUID) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "ContentSyncState" ("contentId", "ownerId", "syncSeq", "changedAt")
  SELECT n.id, n."ownerId", nextval('content_sync_seq'), now()
  FROM "ContentNode" n
  WHERE n.id = target
  ON CONFLICT ("contentId") DO UPDATE
    SET "syncSeq" = EXCLUDED."syncSeq",
        "changedAt" = EXCLUDED."changedAt",
        "ownerId" = EXCLUDED."ownerId";
END $$;

-- ContentNode insert, or an update that changes anything Finder can see.
-- Ignored: displayOrder (Finder has no order; sibling-slot.ts renumbers by raw SQL)
-- and lastViewedAt (viewing is not editing).
--
-- Membership (gap 9): when a node joins or leaves a parent (insert, move, trash,
-- restore, role or type change), the OLD and NEW parent are bumped too, so a note's
-- Finder-only "<noteId>:contents" folder appears or disappears. Bumps write
-- ContentSyncState, never ContentNode, so this cannot recurse up the tree. A move
-- touches three rows however large the subtree: descendants keep their parentId.
CREATE FUNCTION content_sync_on_node() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM content_sync_bump(NEW.id);
    IF NEW."parentId" IS NOT NULL THEN
      PERFORM content_sync_bump(NEW."parentId");
    END IF;
    RETURN NULL;
  END IF;

  IF (to_jsonb(NEW) - 'displayOrder' - 'lastViewedAt')
   = (to_jsonb(OLD) - 'displayOrder' - 'lastViewedAt') THEN
    RETURN NULL;
  END IF;
  PERFORM content_sync_bump(NEW.id);

  IF NEW."parentId" IS DISTINCT FROM OLD."parentId"
     OR NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt"
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW."contentType" IS DISTINCT FROM OLD."contentType" THEN
    IF OLD."parentId" IS NOT NULL THEN
      PERFORM content_sync_bump(OLD."parentId");
    END IF;
    IF NEW."parentId" IS NOT NULL AND NEW."parentId" IS DISTINCT FROM OLD."parentId" THEN
      PERFORM content_sync_bump(NEW."parentId");
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "content_sync_node" AFTER INSERT OR UPDATE ON "ContentNode"
  FOR EACH ROW EXECUTE FUNCTION content_sync_on_node();

-- Payload-like tables: bump each affected node ONCE per statement, so a bulk
-- DataRow write moves one cursor, not thousands. TG_ARGV[0] names the column that
-- holds the node id (contentId, or tableId for DataRow/DataColumn).
-- A DELETE cascading from the node's own delete (trigger depth > 1) is skipped:
-- the purge trigger records that.
CREATE FUNCTION content_sync_on_rows() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN
      RETURN NULL;
    END IF;
    PERFORM content_sync_bump(k.id)
    FROM (SELECT DISTINCT (to_jsonb(o) ->> TG_ARGV[0])::UUID AS id FROM old_rows o) k;
  ELSE
    PERFORM content_sync_bump(k.id)
    FROM (SELECT DISTINCT (to_jsonb(n) ->> TG_ARGV[0])::UUID AS id FROM new_rows n) k;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "NotePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "NotePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "NotePayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "FilePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "FilePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "FilePayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "HtmlPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "HtmlPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "HtmlPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "CodePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "CodePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "CodePayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "FolderPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "FolderPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "FolderPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "ExternalPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "ExternalPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "ExternalPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "ChatPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "ChatPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "ChatPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "VisualizationPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "VisualizationPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "VisualizationPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "DataPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "DataPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "DataPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "HopePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "HopePayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "HopePayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "WorkflowPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "WorkflowPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "WorkflowPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "ShortcutPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "ShortcutPayload" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "ShortcutPayload" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('contentId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "DataRow" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('tableId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "DataRow" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('tableId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "DataRow" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('tableId');
CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "DataColumn" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('tableId');
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "DataColumn" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('tableId');
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "DataColumn" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_rows('tableId');

-- Hard deletes, including cascades from a deleted user: record each purged node
-- and bump its surviving parent.
CREATE FUNCTION content_sync_on_purge() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "ContentSyncPurge" ("contentId", "ownerId", "syncSeq", "purgedAt")
  SELECT o.id, o."ownerId", nextval('content_sync_seq'), now()
  FROM old_rows o
  ON CONFLICT ("contentId") DO UPDATE
    SET "syncSeq" = EXCLUDED."syncSeq",
        "purgedAt" = EXCLUDED."purgedAt";
  -- Gap 9: a purged child leaves its parent. Parents purged in the same statement
  -- are already gone, so content_sync_bump finds no row and does nothing.
  PERFORM content_sync_bump(p.id)
  FROM (SELECT DISTINCT o."parentId" AS id FROM old_rows o WHERE o."parentId" IS NOT NULL) p;
  RETURN NULL;
END $$;

CREATE TRIGGER "content_sync_purge" AFTER DELETE ON "ContentNode"
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_purge();
