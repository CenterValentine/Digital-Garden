-- Finder sync: row links move their database's sync position
-- (docs/notes-feature/work-tracking/FILE-PROVIDER-SYNC-API.md D1, found by `pnpm sync:check`).
--
-- A relation column exports as linked-row titles, so adding or removing a DataRowLink
-- changes the database's .csv. Link writes never touch DataRow, so the DataRow triggers
-- miss them. The link holds no tableId; its column does.
--
-- Unlike content_sync_on_rows, cascades are NOT skipped: deleting a row in database B
-- cascades away links FROM database A, and A's .csv changes. When the whole database is
-- being purged, the join finds no column (or content_sync_bump finds no node) and nothing
-- happens.
--
-- Known limit: a linked row's TITLE changing in another database is not propagated here;
-- that .csv refreshes on its database's next change.

CREATE FUNCTION content_sync_on_row_links() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM content_sync_bump(t."tableId")
    FROM (SELECT DISTINCT c."tableId" FROM old_rows o JOIN "DataColumn" c ON c.id = o."columnId") t;
  ELSE
    PERFORM content_sync_bump(t."tableId")
    FROM (SELECT DISTINCT c."tableId" FROM new_rows n JOIN "DataColumn" c ON c.id = n."columnId") t;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "content_sync_ins" AFTER INSERT ON "DataRowLink" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_row_links();
CREATE TRIGGER "content_sync_upd" AFTER UPDATE ON "DataRowLink" REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_row_links();
CREATE TRIGGER "content_sync_del" AFTER DELETE ON "DataRowLink" REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION content_sync_on_row_links();
