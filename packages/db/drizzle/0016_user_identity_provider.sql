ALTER TABLE "users" RENAME COLUMN "google_sub" TO "subject";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "provider" text DEFAULT 'google' NOT NULL;--> statement-breakpoint
UPDATE "users" SET "provider" = 'dev', "subject" = substr("subject", 5) WHERE "subject" LIKE 'dev:%';--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "provider" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_google_sub_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "users_provider_subject_unique" ON "users" USING btree ("provider","subject");
