ALTER TABLE "customers" ADD COLUMN "follow_up_on" date;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "follow_up_note" text;--> statement-breakpoint
CREATE INDEX "customers_site_follow_up_idx" ON "customers" USING btree ("site_id","follow_up_on") WHERE "customers"."follow_up_on" is not null;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_follow_up_note" CHECK ("customers"."follow_up_note" is null or "customers"."follow_up_on" is not null);