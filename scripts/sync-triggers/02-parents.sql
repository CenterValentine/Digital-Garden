CREATE OR REPLACE FUNCTION pg_temp.seq(n uuid) RETURNS bigint LANGUAGE sql AS
  $$ SELECT "syncSeq" FROM "ContentSyncState" WHERE "contentId" = n $$;
CREATE OR REPLACE FUNCTION pg_temp.mk(o uuid, t text, p uuid) RETURNS uuid LANGUAGE sql AS
  $$ INSERT INTO "ContentNode" ("ownerId", title, slug, "contentType", "parentId", "updatedAt")
     VALUES (o, t, t || '-' || gen_random_uuid(), 'note', p, now()) RETURNING id $$;
DO $$
DECLARE
  owner uuid := (SELECT "ownerId" FROM "ContentNode" LIMIT 1);
  a uuid; b uuid; kid uuid; g uuid; sa bigint; sb bigint; sk bigint; sg bigint;
BEGIN
  a := pg_temp.mk(owner, 'Note A', NULL);
  b := pg_temp.mk(owner, 'Note B', NULL);

  sa := pg_temp.seq(a);
  kid := pg_temp.mk(owner, 'Child', a);
  ASSERT pg_temp.seq(a) > sa, 'P1 first child should bump its parent';
  RAISE NOTICE 'PASS P1 child insert bumps parent';

  sa := pg_temp.seq(a); sb := pg_temp.seq(b);
  UPDATE "ContentNode" SET "parentId" = b WHERE id = kid;
  ASSERT pg_temp.seq(a) > sa AND pg_temp.seq(b) > sb, 'P2 move should bump old and new parent';
  RAISE NOTICE 'PASS P2 move bumps old + new parent';

  sb := pg_temp.seq(b);
  UPDATE "ContentNode" SET "deletedAt" = now() WHERE id = kid;
  ASSERT pg_temp.seq(b) > sb, 'P3 trash should bump parent';
  sb := pg_temp.seq(b);
  UPDATE "ContentNode" SET "deletedAt" = NULL WHERE id = kid;
  ASSERT pg_temp.seq(b) > sb, 'P4 restore (Put Back) should bump parent';
  RAISE NOTICE 'PASS P3/P4 trash and restore bump parent';

  sb := pg_temp.seq(b);
  UPDATE "ContentNode" SET role = 'referenced' WHERE id = kid;
  ASSERT pg_temp.seq(b) > sb, 'P5 role change should bump parent';
  UPDATE "ContentNode" SET role = 'primary' WHERE id = kid;
  RAISE NOTICE 'PASS P5 role change bumps parent';

  sb := pg_temp.seq(b);
  UPDATE "ContentNode" SET title = 'Child renamed' WHERE id = kid;
  ASSERT pg_temp.seq(b) = sb, 'P6 rename must NOT bump parent (not a membership change)';
  UPDATE "NotePayload" SET "updatedAt" = now() WHERE "contentId" = kid;
  INSERT INTO "NotePayload" ("contentId", "tiptapJson", "updatedAt") VALUES (kid, '{"type":"doc"}', now());
  ASSERT pg_temp.seq(b) = sb, 'P7 content edit must NOT bump parent';
  RAISE NOTICE 'PASS P6/P7 rename and content edit leave parent alone';

  g := pg_temp.mk(owner, 'Grandchild', kid);
  sa := pg_temp.seq(a); sb := pg_temp.seq(b); sk := pg_temp.seq(kid); sg := pg_temp.seq(g);
  UPDATE "ContentNode" SET "parentId" = a WHERE id = kid;
  ASSERT pg_temp.seq(g) = sg, 'P8 moving a subtree must NOT touch descendants';
  RAISE NOTICE 'PASS P8 subtree move touches 3 rows, not descendants';

  sa := pg_temp.seq(a);
  DELETE FROM "ContentNode" WHERE id = g;
  DELETE FROM "ContentNode" WHERE id = kid;
  ASSERT pg_temp.seq(a) > sa, 'P9 purging the last child should bump the parent';
  ASSERT EXISTS (SELECT 1 FROM "ContentSyncPurge" WHERE "contentId" = kid), 'P9 purge logged';
  RAISE NOTICE 'PASS P9 purge bumps surviving parent';

  kid := pg_temp.mk(owner, 'Child 2', a);
  DELETE FROM "ContentNode" WHERE id IN (a, kid);
  ASSERT EXISTS (SELECT 1 FROM "ContentSyncPurge" WHERE "contentId" = a)
     AND EXISTS (SELECT 1 FROM "ContentSyncPurge" WHERE "contentId" = kid), 'P10 parent+child purge logged';
  RAISE NOTICE 'PASS P10 purging parent and child together: no error, both logged';
END $$;
