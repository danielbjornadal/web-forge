ALTER TABLE "sites" ADD COLUMN "plan" text;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "plan_extras" jsonb DEFAULT '{}'::jsonb NOT NULL;