ALTER TABLE "domains" DROP CONSTRAINT "domains_hostname_unique";--> statement-breakpoint
DROP INDEX "domains_site_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "domains_one_active_per_hostname" ON "domains" USING btree ("hostname") WHERE "domains"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "domains_site_hostname_key" ON "domains" USING btree ("site_id","hostname");