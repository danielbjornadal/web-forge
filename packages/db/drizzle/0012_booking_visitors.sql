ALTER TABLE "bookings" ADD COLUMN "page_path" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "ip_hash" text;--> statement-breakpoint
CREATE INDEX "bookings_site_ip_created_idx" ON "bookings" USING btree ("site_id","ip_hash","created_at");