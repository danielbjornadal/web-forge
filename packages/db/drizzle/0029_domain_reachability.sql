ALTER TABLE "domains" ADD COLUMN "unreachable_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN "unreachable_reason" text;