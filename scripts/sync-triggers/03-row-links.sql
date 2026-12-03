CREATE OR REPLACE FUNCTION pg_temp.seq(n uuid) RETURNS bigint LANGUAGE sql AS
  $$ SELECT "syncSeq" FROM "ContentSyncState" WHERE "contentId" = n $$;
DO $$
DECLARE
  owner uuid := (SELECT "ownerId" FROM "ContentNode" LIMIT 1);
  ta uuid; tb uuid; col uuid; ra uuid; rb uuid; sa bigint; sb bigint;
BEGIN
  INSERT INTO "ContentNode" ("ownerId", title, slug, "contentType", "updatedAt") VALUES (owner, 'DB A', 'dba-' || gen_random_uuid(), 'data', now()) RETURNING id INTO ta;
  INSERT INTO "ContentNode" ("ownerId", title, slug, "contentType", "updatedAt") VALUES (owner, 'DB B', 'dbb-' || gen_random_uuid(), 'data', now()) RETURNING id INTO tb;
  INSERT INTO "DataPayload" ("contentId", "updatedAt") VALUES (ta, now()), (tb, now());
  INSERT INTO "DataColumn" ("tableId", key, name, type, position, "updatedAt") VALUES (ta, 'rel', 'Rel', 'relation', 'a', now()) RETURNING id INTO col;
  INSERT INTO "DataRow" ("tableId", "sortKey", "updatedAt") VALUES (ta, 'r1', now()) RETURNING id INTO ra;
  INSERT INTO "DataRow" ("tableId", "sortKey", "updatedAt") VALUES (tb, 'r1', now()) RETURNING id INTO rb;

  sa := pg_temp.seq(ta); sb := pg_temp.seq(tb);
  INSERT INTO "DataRowLink" ("columnId", "fromRowId", "toRowId", position) VALUES (col, ra, rb, 'a');
  ASSERT pg_temp.seq(ta) > sa, 'L1 adding a link should bump its database';
  ASSERT pg_temp.seq(tb) = sb, 'L1 the linked-to database is unchanged';
  RAISE NOTICE 'PASS L1 link insert bumps the column''s database only';

  sa := pg_temp.seq(ta);
  DELETE FROM "DataRow" WHERE id = rb;
  ASSERT pg_temp.seq(ta) > sa, 'L2 deleting the target row cascades the link away → A changes';
  RAISE NOTICE 'PASS L2 cascade from another database bumps A';

  DELETE FROM "ContentNode" WHERE id IN (ta, tb);
  RAISE NOTICE 'PASS L3 purging both databases: no trigger errors';
END $$;
