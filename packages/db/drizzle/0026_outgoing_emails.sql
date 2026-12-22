CREATE TABLE "outgoing_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid,
	"booking_id" uuid,
	"submission_id" uuid,
	"audience" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"message" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_error" text,
	"dedupe_key" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outgoing_emails_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "outgoing_emails_status_check" CHECK ("outgoing_emails"."status" in ('pending', 'sent', 'failed')),
	CONSTRAINT "outgoing_emails_audience_check" CHECK ("outgoing_emails"."audience" in ('customer', 'employee', 'business', 'operator')),
	CONSTRAINT "outgoing_emails_message_check" CHECK (("outgoing_emails"."status" = 'pending') = ("outgoing_emails"."message" is not null))
);
--> statement-breakpoint
ALTER TABLE "outgoing_emails" ADD CONSTRAINT "outgoing_emails_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outgoing_emails" ADD CONSTRAINT "outgoing_emails_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outgoing_emails" ADD CONSTRAINT "outgoing_emails_submission_id_form_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outgoing_emails_due_idx" ON "outgoing_emails" USING btree ("next_attempt_at") WHERE "outgoing_emails"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "outgoing_emails_booking_idx" ON "outgoing_emails" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "outgoing_emails_submission_idx" ON "outgoing_emails" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "outgoing_emails_site_idx" ON "outgoing_emails" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "outgoing_emails_created_idx" ON "outgoing_emails" USING btree ("created_at");--> statement-breakpoint
UPDATE "form_submissions" SET "mail_error" = 'site_not_live' WHERE "mail_error" = 'site_unclaimed';--> statement-breakpoint
UPDATE "sites" SET "live_at" = coalesce("claimed_at", now()) WHERE "status" = 'claimed' AND "live_at" IS NULL AND NOT EXISTS (SELECT 1 FROM "audit_log" WHERE "audit_log"."site_id" = "sites"."id" AND "audit_log"."action" = 'site.go_private');