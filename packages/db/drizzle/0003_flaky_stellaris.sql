ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_site_id_sites_id_fk";
--> statement-breakpoint
ALTER TABLE "sites" DROP CONSTRAINT "sites_published_snapshot_id_snapshots_id_fk";
--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_workspace_id_unique" UNIQUE("workspace_id","id");--> statement-breakpoint
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_site_id_unique" UNIQUE("site_id","id");--> statement-breakpoint
DROP INDEX "sites_workspace_idx";--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_site_fk" FOREIGN KEY ("workspace_id","site_id") REFERENCES "public"."sites"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Deleting the published snapshot clears published_snapshot_id only; a plain SET NULL would also null sites.id.
ALTER TABLE "sites" ADD CONSTRAINT "sites_published_snapshot_fk" FOREIGN KEY ("id","published_snapshot_id") REFERENCES "public"."snapshots"("site_id","id") ON DELETE SET NULL ("published_snapshot_id") ON UPDATE no action;
