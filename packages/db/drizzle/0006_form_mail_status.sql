ALTER TABLE "form_submissions" ADD COLUMN "mail_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD COLUMN "mail_error" text;--> statement-breakpoint
CREATE INDEX "form_submissions_site_ip_created_idx" ON "form_submissions" USING btree ("site_id","ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "form_submissions_created_idx" ON "form_submissions" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_mail_status_check" CHECK ("form_submissions"."mail_status" in ('pending', 'sent', 'failed', 'skipped'));