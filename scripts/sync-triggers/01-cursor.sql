CREATE OR REPLACE FUNCTION pg_temp.seq(n uuid) RETURNS bigint LANGUAGE sql AS
  $$ SELECT "syncSeq" FROM "ContentSyncState" WHERE "contentId" = n $$;
DO $$
DECLARE
  owner uuid := (SELECT "ownerId" FROM "ContentNode" LIMIT 1);
  note uuid; tbl uuid; s0 bigint; s1 bigint; v0 bigint; v1 bigint;
BEGIN
  -- 1. insert a node → gets a position
  INSERT INTO "ContentNode" ("ownerId", title, slug, "contentType", "updatedAt")
    VALUES (owner, 'Sync test', 'sync-test-' || gen_random_uuid(), 'note', now()) RETURNING id INTO note;
  s0 := pg_temp.seq(note);
  ASSERT s0 IS NOT NULL, '1 insert should create a sync position';
  RAISE NOTICE 'PASS 1 node insert → position %', s0;

  -- 2. payload insert (a collab-style write) → moves
  INSERT INTO "NotePayload" ("contentId", "tiptapJson", "updatedAt") VALUES (note, '{"type":"doc"}', now());
  s1 := pg_temp.seq(note); ASSERT s1 > s0, '2 payload insert should move'; s0 := s1;
  RAISE NOTICE 'PASS 2 payload insert moves';

  -- 3. payload update alone (ContentNode untouched, like Hocuspocus) → moves
  UPDATE "NotePayload" SET "tiptapJson" = '{"type":"doc","content":[]}' WHERE "contentId" = note;
  s1 := pg_temp.seq(note); ASSERT s1 > s0, '3 payload-only update should move'; s0 := s1;
  RAISE NOTICE 'PASS 3 payload-only update moves';

  -- 4. displayOrder-only (sibling-slot raw SQL) → does NOT move
  UPDATE "ContentNode" SET "displayOrder" = "displayOrder" + 7 WHERE id = note;
  ASSERT pg_temp.seq(note) = s0, '4 reorder must not move';
  RAISE NOTICE 'PASS 4 reorder ignored';

  -- 5. lastViewedAt-only → does NOT move
  UPDATE "ContentNode" SET "lastViewedAt" = now() WHERE id = note;
  ASSERT pg_temp.seq(note) = s0, '5 view must not move';
  RAISE NOTICE 'PASS 5 view ignored';

  -- 6. rename → moves
  UPDATE "ContentNode" SET title = 'Renamed' WHERE id = note;
  s1 := pg_temp.seq(note); ASSERT s1 > s0, '6 rename should move'; s0 := s1;
  RAISE NOTICE 'PASS 6 rename moves';

  -- 7. soft delete → moves (feed reports it as deleted)
  UPDATE "ContentNode" SET "deletedAt" = now() WHERE id = note;
  s1 := pg_temp.seq(note); ASSERT s1 > s0, '7 soft delete should move';
  RAISE NOTICE 'PASS 7 soft delete moves';

  -- 8. bulk DataRow insert of 50 rows → ONE bump for the table node
  INSERT INTO "ContentNode" ("ownerId", title, slug, "contentType", "updatedAt")
    VALUES (owner, 'Sync db', 'sync-db-' || gen_random_uuid(), 'data', now()) RETURNING id INTO tbl;
  INSERT INTO "DataPayload" ("contentId", "updatedAt") VALUES (tbl, now());
  v0 := pg_temp.seq(tbl);
  INSERT INTO "DataRow" ("tableId", "sortKey", "updatedAt")
    SELECT tbl, 'k' || lpad(g::text, 4, '0'), now() FROM generate_series(1, 50) g;
  v1 := pg_temp.seq(tbl);
  ASSERT v1 = (SELECT last_value FROM content_sync_seq), '8 table node should hold the newest position';
  ASSERT v1 - v0 = 1, format('8 bulk insert should bump once, moved by %s', v1 - v0);
  RAISE NOTICE 'PASS 8 50-row insert → one bump';

  -- 9. bulk DataRow update → one bump
  UPDATE "DataRow" SET "sortKey" = "sortKey" || 'x' WHERE "tableId" = tbl;
  ASSERT pg_temp.seq(tbl) = v1 + 1, '9 bulk update should bump once';
  RAISE NOTICE 'PASS 9 50-row update → one bump';

  -- 10. hard delete → purge logged, state row cascades away, no error from payload cascade
  DELETE FROM "ContentNode" WHERE id = note;
  ASSERT pg_temp.seq(note) IS NULL, '10 state row should cascade away';
  ASSERT EXISTS (SELECT 1 FROM "ContentSyncPurge" WHERE "contentId" = note AND "syncSeq" > s1),
    '10 purge should be logged with a newer position';
  RAISE NOTICE 'PASS 10 hard delete → purge logged';

  -- 11. hard delete of a node with 50 rows (cascades through DataPayload → DataRow)
  DELETE FROM "ContentNode" WHERE id = tbl;
  ASSERT EXISTS (SELECT 1 FROM "ContentSyncPurge" WHERE "contentId" = tbl), '11 cascade purge logged';
  RAISE NOTICE 'PASS 11 cascading purge logged, no trigger errors';
END $$;
