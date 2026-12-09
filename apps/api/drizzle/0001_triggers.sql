-- Global sequence used as the sync cursor (SPEC §9.3).
CREATE SEQUENCE IF NOT EXISTS "sync_version_seq";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "sync_bump"() RETURNS trigger AS $$
BEGIN
  NEW."version" := nextval('sync_version_seq');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "touch_updated_at"() RETURNS trigger AS $$
BEGIN
  NEW."updated_at" := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "users_sync_bump_ins" BEFORE INSERT ON "users" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
-- Only fields that devices care about bump the version (not failed_logins / locked_until).
CREATE TRIGGER "users_sync_bump_upd" BEFORE UPDATE ON "users" FOR EACH ROW
  WHEN (OLD."name" IS DISTINCT FROM NEW."name" OR OLD."email" IS DISTINCT FROM NEW."email"
     OR OLD."role" IS DISTINCT FROM NEW."role" OR OLD."active" IS DISTINCT FROM NEW."active"
     OR OLD."pin_hash" IS DISTINCT FROM NEW."pin_hash")
  EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "devices_sync_bump_ins" BEFORE INSERT ON "devices" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
-- last_seen_at / secret_hash changes are not synced to devices.
CREATE TRIGGER "devices_sync_bump_upd" BEFORE UPDATE ON "devices" FOR EACH ROW
  WHEN (OLD."name" IS DISTINCT FROM NEW."name" OR OLD."prefix" IS DISTINCT FROM NEW."prefix"
     OR OLD."active" IS DISTINCT FROM NEW."active")
  EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "categories_sync_bump" BEFORE INSERT OR UPDATE ON "categories" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "products_sync_bump" BEFORE INSERT OR UPDATE ON "products" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "customers_sync_bump" BEFORE INSERT OR UPDATE ON "customers" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "suppliers_sync_bump" BEFORE INSERT OR UPDATE ON "suppliers" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "settings_sync_bump" BEFORE INSERT OR UPDATE ON "settings" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "stock_moves_sync_bump" BEFORE INSERT ON "stock_moves" FOR EACH ROW EXECUTE FUNCTION "sync_bump"();
--> statement-breakpoint
CREATE TRIGGER "users_touch" BEFORE UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "devices_touch" BEFORE UPDATE ON "devices" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "categories_touch" BEFORE UPDATE ON "categories" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "products_touch" BEFORE UPDATE ON "products" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "customers_touch" BEFORE UPDATE ON "customers" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "suppliers_touch" BEFORE UPDATE ON "suppliers" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "purchases_touch" BEFORE UPDATE ON "purchases" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "settings_touch" BEFORE UPDATE ON "settings" FOR EACH ROW EXECUTE FUNCTION "touch_updated_at"();
--> statement-breakpoint
-- The audit log is append-only (SPEC §10).
CREATE OR REPLACE FUNCTION "audit_log_immutable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_update" BEFORE UPDATE OR DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION "audit_log_immutable"();
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_truncate" BEFORE TRUNCATE ON "audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "audit_log_immutable"();
