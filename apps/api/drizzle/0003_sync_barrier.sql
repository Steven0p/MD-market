-- A row takes its version when it is written but appears when its transaction commits, so a slow
-- transaction (a product import) can appear after faster ones with higher versions. A register that
-- had already pulled past it would never see those rows. Writers hold this shared lock until they
-- commit; /sync/pull only moves the cursor past versions nobody is still writing (sync/service.ts).
CREATE OR REPLACE FUNCTION "sync_bump"() RETURNS trigger AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(7305);
  NEW."version" := nextval('sync_version_seq');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
